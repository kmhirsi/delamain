import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { EVENTS_FILE, GUARD_ENV, POLICY_FILE } from './agy-guard.mjs';
import { agyBlocks, agySkill, grantOf, isAllowed } from './pet-agy.mjs';
import { checkAttach } from './pet-prompt.mjs';
import { petSessions } from './pet-session.mjs';

const top = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'pet-agy-')));
after(() => rmSync(top, { recursive: true, force: true }));

const OPTIONS = [
  { optionId: 'allow', kind: 'allow_once' },
  { optionId: 'deny', kind: 'reject_once' },
];
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

function scripted({ knows = () => true, opens = () => true } = {}) {
  const box = { children: [] };
  box.spawn = (bin, argv, { env }) => {
    const child = new EventEmitter();
    Object.assign(child, {
      argv,
      folder: env[GUARD_ENV],
      seen: [],
      prompts: [],
      picks: [],
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => {
        child.killed = true;
      },
    });
    const send = (message) => child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    const answers = {
      'session/new': () => (opens() ? { result: { sessionId: 's-new' } } : { error: { message: 'not signed in' } }),
      'session/resume': ({ sessionId }) => (knows(sessionId) ? { result: {} } : { error: { message: 'unknown' } }),
    };
    const take = ({ id, method, params, result }) => {
      if (method === undefined) {
        child.picks.push([id, result.outcome.optionId ?? null]);
        return;
      }
      child.seen.push([method, params]);
      if (method === 'session/prompt') {
        for (const open of child.prompts.splice(0)) {
          send({ id: open, result: { stopReason: 'end_turn' } });
        }
        child.prompts.push(id);
      } else if (method === 'session/cancel') {
        child.end();
      } else {
        send({ id, ...(answers[method]?.(params) ?? { result: {} }) });
      }
    };
    child.stdin.on('data', (data) =>
      String(data)
        .trim()
        .split('\n')
        .forEach((line) => take(JSON.parse(line))),
    );
    child.end = (usage = { inputTokens: 100, outputTokens: 10 }) => {
      for (const id of child.prompts.splice(0)) {
        send({ id, result: { stopReason: 'end_turn', usage } });
      }
    };
    child.update = (update) => send({ method: 'session/update', params: { update } });
    child.say = (text) => child.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    child.ask = (id, name, args) => {
      const toolCall = { toolCallId: id, name, args };
      send({ id: `rpc-${id}`, method: 'session/request_permission', params: { toolCall, options: OPTIONS } });
    };
    child.did = (toolCallId, name, args, status = 'completed', more = {}) =>
      child.update({ sessionUpdate: 'tool_call_update', toolCallId, name, args, status, ...more });
    child.hook = (line) => appendFileSync(path.join(child.folder, EVENTS_FILE), `${JSON.stringify(line)}\n`);
    child.sent = (method) => child.seen.filter(([name]) => name === method).map(([, params]) => params);
    child.texts = () => child.sent('session/prompt').map(({ prompt }) => prompt.map((block) => block.text).join('|'));
    box.children.push(child);
    return child;
  };
  return box;
}

let count = 0;
async function chat({ mode = 'default', allow = [], agy = scripted(), root = null } = {}) {
  count += 1;
  const at = root ?? path.join(top, `r${count}`);
  mkdirSync(path.join(at, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(at, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { allow } }));
  const pet = petSessions({
    root: at,
    spawn: agy.spawn,
    agyBin: 'agy',
    home: path.join(top, 'home'),
    passport: () => Promise.reject(new Error('none')),
    dir: path.join(at, 'pet'),
  });
  const settings = { provider: 'antigravity', mode };
  const { id } = await pet.send({ id: null, text: 'Hello', attach: checkAttach({}), settings });
  await tick();
  const see = () => pet.view({ id, wait: 0 });
  const items = async (kind) => (await see()).changed.map(([, item]) => item).filter((item) => item.kind === kind);
  const send = (text, more = {}) => pet.send({ id, text, attach: checkAttach({}), ...more });
  return { pet, id, root: at, agy, child: agy.children[0], see, items, send };
}

describe('a chat on Antigravity', () => {
  it('opens one session with its guard, its tools and its settings, and keeps it for the next message', async () => {
    const { pet, root, child, agy, see, items, send } = await chat();
    assert.equal(child.argv[0], 'acp');
    const hooks = path.join(child.argv[child.argv.indexOf('--add-dir') + 1], '.agents', 'hooks.json');
    assert.match(readFileSync(hooks, 'utf8'), /agy-guard\.mjs/u);
    const policy = JSON.parse(readFileSync(path.join(child.folder, POLICY_FILE), 'utf8'));
    assert.deepEqual([policy.mode, policy.root], ['default', root]);
    const [setup] = child.sent('session/new');
    assert.equal(setup.mcpServers[0].name, SERVER);
    assert.deepEqual(
      child.sent('session/set_config_option').map(({ configId, value }) => [configId, value]),
      [
        ['model', 'gemini-4-neon'],
        ['thought_level', 'medium'],
        ['mode', 'default'],
      ],
    );
    assert.match(child.texts()[0], /MESSAGE OF THE OWNER:\nHello$|^Hello/u);
    child.say('Hi.');
    child.end();
    await tick();
    assert.deepEqual(
      (await items('say')).map((item) => item.text),
      ['Hi.'],
    );
    const { meta } = await see();
    assert.deepEqual([meta.busy, meta.session], [false, 's-new']);
    assert.ok(meta.cost > 0);
    await send('More');
    await tick();
    assert.equal(agy.children.length, 1);
    assert.equal(child.texts().length, 2);
    pet.close();
  });

  it('asks the owner, and goes on after yes; for this chat covers every edit in the repo', async () => {
    const { pet, id, root, child, items } = await chat();
    const file = { Path: path.join(root, 'a.md'), Content: 'x' };
    child.ask('c1', 'write_file', file);
    await tick();
    const [ask] = await items('ask');
    assert.match(ask.title, /a\.md/u);
    pet.answer({ id, ask: ask.id, choice: 'yes' });
    child.did('c1', 'write_file', file);
    child.ask('c2', 'write_file', file);
    await tick();
    pet.answer({ id, ask: (await items('ask'))[1].id, choice: 'always' });
    child.did('c2', 'write_file', file);
    child.ask('c3', 'edit_file', { Path: path.join(root, 'b.md') });
    child.ask('c4', 'write_file', { Path: path.join(top, 'outside.md'), Content: 'x' });
    await tick();
    assert.deepEqual(child.picks, [
      ['rpc-c1', 'allow'],
      ['rpc-c2', 'allow'],
      ['rpc-c3', 'allow'],
    ]);
    assert.equal((await items('ask')).length, 3);
    pet.close();
  });

  it('tells the agent about a no, so it says what it would do instead', async () => {
    const { pet, id, child, items, see } = await chat();
    child.ask('c1', 'run_command', { CommandLine: 'npm i' });
    await tick();
    const [ask] = await items('ask');
    pet.answer({ id, ask: ask.id, choice: 'no' });
    child.end();
    await tick();
    assert.deepEqual(child.picks, [['rpc-c1', 'deny']]);
    assert.match(child.texts()[1], /The owner said no/u);
    assert.equal((await see()).meta.busy, true);
    child.say('I would use what is there.');
    child.end();
    await tick();
    assert.equal(child.texts().length, 2);
    assert.equal((await see()).meta.busy, false);
    pet.close();
  });

  it('does not ask for the tools of Delamain, for what the repo allows, or when it acts alone', async () => {
    const { pet, id, child, items } = await chat({ allow: ['Bash(npm test *)'] });
    child.ask('c1', `mcp_${SERVER}_show`, { view: 'plan' });
    child.ask('c2', 'run_command', { CommandLine: 'npm test a.mjs' });
    await tick();
    pet.set({ id, mode: 'auto' });
    child.ask('c3', 'run_command', { CommandLine: 'node x.mjs' });
    await tick();
    pet.set({ id, mode: 'plan' });
    child.ask('c4', 'run_command', { CommandLine: 'npm test a.mjs' });
    await tick();
    assert.deepEqual(
      child.picks.map(([, choice]) => choice),
      ['allow', 'allow', 'allow', 'deny'],
    );
    assert.equal((await items('ask')).length, 0);
    assert.equal(JSON.parse(readFileSync(path.join(child.folder, POLICY_FILE), 'utf8')).mode, 'plan');
    pet.close();
  });

  it('stops the chat with a loud note when an edit was not asked for', async () => {
    const { pet, root, child, agy, items, send } = await chat();
    child.did('c1', 'write_file', { Path: path.join(root, 'a.md'), Content: 'x' });
    await tick();
    const [note] = await items('note');
    assert.equal(note.tone, 'bad');
    assert.match(note.text, /without asking/u);
    assert.equal(child.killed, true);
    await send('Go on');
    await tick();
    assert.equal(agy.children.length, 1);
    assert.match((await items('note')).at(-1).text, /Start a new chat/u);
    pet.close();
  });

  it('takes a message while it works, and stops without the words that come late', async () => {
    const { pet, id, child, items, see, send } = await chat();
    child.say('One, two');
    await tick();
    await send('Say red instead');
    await tick();
    assert.equal(child.texts().length, 2);
    child.say(', three.');
    child.update({ sessionUpdate: 'usage_update', used: 10, size: 100 });
    child.say('\n\nRed.');
    await tick();
    child.ask('c1', 'run_command', { CommandLine: 'npm i' });
    await tick();
    pet.stop({ id });
    child.say('late');
    await tick();
    assert.deepEqual(
      (await items('say')).map((item) => item.text),
      ['One, two, three.', 'Red.'],
    );
    assert.deepEqual(child.picks, [['rpc-c1', null]]);
    assert.equal((await items('ask'))[0].state, 'no');
    assert.equal((await see()).meta.busy, false);
    pet.close();
  });

  it('sends nothing that was stopped before it went, and gives it with the next message', async () => {
    const { pet, id, child, see, send } = await chat({ mode: 'auto' });
    child.end();
    await tick();
    pet.set({ id, effort: 'high' });
    await send('Delete it all');
    pet.stop({ id });
    await tick();
    assert.deepEqual([child.texts().length, (await see()).meta.busy], [1, false]);
    await send('Only list it');
    await tick();
    assert.equal(child.texts().length, 2);
    assert.match(child.texts()[1], /Delete it all[\s\S]*Only list it/u);
    child.say('Listed.');
    await tick();
    pet.stop({ id });
    child.ask('c1', 'run_command', { CommandLine: 'node x' });
    await tick();
    assert.equal(
      child.picks.some(([, choice]) => choice === 'allow'),
      false,
    );
    pet.close();
  });

  it('keeps the first message when the chat could not open', async () => {
    const agy = scripted({ opens: () => agy.children.length > 1 });
    const { pet, send, items, see } = await chat({ agy });
    assert.match((await items('note'))[0].text, /could not open/u);
    assert.equal((await see()).meta.busy, false);
    await send('Try again');
    await tick();
    assert.match(agy.children[1].texts()[0], /Hello[\s\S]*Try again/u);
    pet.close();
  });

  it('keeps the rules of the repo when it acts alone and the hook does not run', async () => {
    const { pet, child } = await chat({ mode: 'auto' });
    child.ask('c1', 'run_command', { CommandLine: 'git push origin main' });
    await tick();
    assert.deepEqual(child.picks, [['rpc-c1', 'deny']]);
    pet.close();
  });

  it('is free while only a background command runs, and stops that command on request', async () => {
    const { pet, id, child, see } = await chat({ mode: 'auto' });
    const args = { CommandLine: 'npm start' };
    child.hook({ event: 'PreToolUse', chat: 's-new', root: 's-new', id: 'c1', step: 3 });
    await tick(300);
    child.did('c1', 'run_command', args, 'in_progress');
    child.say('It runs.');
    child.hook({ event: 'Stop', chat: 's-new', root: 's-new' });
    await tick(300);
    const { meta } = await see();
    assert.deepEqual([meta.busy, meta.tasks[0].id, meta.tasks[0].state], [false, 'task-3', 'run']);
    pet.stopTask({ id, task: 'task-3' });
    await tick();
    assert.match(child.texts()[1], /background task s-new\/task-3/u);
    const content = [{ type: 'content', content: { type: 'text', text: 'terminated by signal or canceled' } }];
    child.did('c1', 'run_command', args, 'failed', { content });
    child.end();
    await tick();
    assert.equal((await see()).meta.tasks[0].state, 'stopped');
    pet.close();
  });

  it('says so when a background command goes on after a stop', async () => {
    const { pet, id, child, see, items } = await chat({ mode: 'auto' });
    child.did('c1', 'run_command', { CommandLine: 'npm start' }, 'in_progress');
    child.say('It runs.');
    await tick();
    pet.stopTask({ id, task: 'c1' });
    await tick();
    child.end();
    await tick();
    assert.equal((await see()).meta.tasks[0].state, 'run');
    assert.match((await items('note')).at(-1).text, /did not stop/u);
    pet.close();
  });

  it('resumes its session in a new process, or starts from a summary when the session is gone', async () => {
    const agy = scripted({ knows: (session) => session === 's-new' && agy.children.length < 3 });
    const { pet, child, send, items } = await chat({ agy });
    child.say('Hi.');
    child.end();
    await tick();
    child.emit('close');
    await send('Again');
    await tick();
    assert.deepEqual(
      [agy.children[1].sent('session/resume').length, agy.children[1].sent('session/new').length],
      [1, 0],
    );
    agy.children[1].end();
    await tick();
    agy.children[1].emit('close');
    await send('And now');
    await tick();
    assert.equal(agy.children[2].sent('session/new').length, 1);
    assert.match(agy.children[2].texts()[0], /OWNER: Hello/u);
    assert.match((await items('note')).at(-1).text, /summary/u);
    pet.close();
  });

  it('makes a chat over its size shorter before the next message', async () => {
    const { pet, child, send, see } = await chat();
    pet.setSize(100_000);
    child.update({ sessionUpdate: 'usage_update', used: 120_000, size: 1_000_000 });
    await tick();
    child.end();
    await tick();
    await send('Go on');
    await tick();
    assert.equal(child.texts().at(-1), '/compact');
    child.end();
    await tick();
    assert.match(child.texts().at(-1), /Go on/u);
    assert.equal((await see()).meta.busy, true);
    child.end();
    await tick();
    await send('Once more');
    await tick();
    assert.match(child.texts().at(-1), /Once more/u, 'it is not made shorter twice for the same size');
    pet.close();
  });

  it('makes the chat shorter, and changes model and effort while it is open', async () => {
    const { pet, id, child, items, send } = await chat();
    child.end();
    await tick();
    await send('', { skill: 'compact' });
    await tick();
    assert.equal(child.texts()[1], '/compact');
    child.end();
    await tick();
    assert.match((await items('note'))[0].text, /shorter/u);
    pet.set({ id, model: 'gemini-4-carbon', effort: 'xhigh' });
    await tick();
    assert.deepEqual(
      child
        .sent('session/set_config_option')
        .slice(-3)
        .map(({ value }) => value),
      ['gemini-4-carbon', 'high', 'default'],
    );
    pet.close();
  });
});

describe('what an Antigravity chat may do and gets', () => {
  it('reads the rules of the repo word by word, and never for a chain of commands', () => {
    const rules = ['Bash(npm test *)', 'Bash(git status)', 'Edit(*)'];
    assert.equal(isAllowed('npm test a.mjs', rules), true);
    assert.equal(isAllowed('npm tests', rules), false);
    assert.equal(isAllowed('git status', rules), true);
    assert.equal(isAllowed('git status -s', rules), false);
    assert.equal(isAllowed('npm test; rm -rf x', rules), false);
    assert.equal(isAllowed('npm test $(x)', rules), false);
    assert.equal(isAllowed('npm test (Remove-Item x)', rules), false);
  });

  it('keeps a yes for this chat to the same kind of work', () => {
    const root = path.join(top, 'repo');
    const outside = path.join(top, 'x.md');
    assert.equal(grantOf({ name: 'edit_file', args: { Path: 'a.md' } }, root), 'edit');
    assert.equal(grantOf({ name: 'edit_file', args: { Path: outside } }, root), `edit:${outside}`);
    assert.equal(grantOf({ name: 'run_command', args: { CommandLine: 'npm i' } }, root), 'run:npm i');
    assert.equal(grantOf({ name: 'search_web', args: {} }, root), 'tool:WebSearch');
    const tool = { ServerName: 'mail', ToolName: 'read', Arguments: '{}' };
    assert.equal(grantOf({ name: 'call_mcp_tool', args: tool }, root), 'tool:mcp__mail__read');
    assert.equal(grantOf({ name: 'send_command_input', args: { Input: 'y' } }, root), null);
    assert.equal(grantOf({ name: 'run_command', args: { CommandLine: 'ls', Cwd: top } }, root), null);
    const rules = path.join(root, 'docs', 'agents', 'board.json');
    assert.equal(grantOf({ name: 'edit_file', args: { Path: rules } }, root), `edit:${rules}`);
  });

  it('sends pictures as pictures, and points to the file of a skill', () => {
    const uploads = [
      { kind: 'image', type: 'image/jpeg', bytes: Buffer.from('j') },
      { kind: 'pdf', type: 'application/pdf', bytes: Buffer.from('p') },
    ];
    assert.deepEqual(agyBlocks('Hi', { uploads }), [
      { type: 'text', text: 'Hi' },
      { type: 'image', mimeType: 'image/jpeg', data: 'ag==' },
    ]);
    const root = path.join(top, 'skills');
    const file = path.join(root, '.claude', 'skills', 'tdd', 'SKILL.md');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '# TDD');
    assert.ok(agySkill({ root, home: top, name: 'tdd' }).includes(file));
    assert.equal(agySkill({ root, home: top, name: 'gone' }), '/gone');
  });
});
