import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { checkMentions, checkPastes, checkUploads } from './pet-input.mjs';
import { checkAttach, inRoot, petMessage, readFiles } from './pet-prompt.mjs';
import { answerLine, petArgs, petSessions } from './pet-session.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'pet-'));
writeFileSync(path.join(root, 'a.md'), '# A');
after(() => rmSync(root, { recursive: true, force: true }));

function fakeSpawn() {
  const calls = [];
  const spawn = (bin, argv) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.written = [];
    child.stdin.on('data', (d) =>
      child.written.push(
        ...String(d)
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l)),
      ),
    );
    child.kill = () => {};
    child.feed = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    calls.push({ bin, argv, child });
    return child;
  };
  return { spawn, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 10));
const b64 = (text) => Buffer.from(text).toString('base64');
const sessions = (spawn) =>
  petSessions({
    root,
    spawn,
    bin: 'claude',
    passport: () => Promise.reject(new Error('none')),
    dir: path.join(root, 'pet'),
  });

describe('the pet session, edits', () => {
  it('tells the server after the agent changed a file, once per edit and not for a read', async () => {
    const { spawn, calls } = fakeSpawn();
    let edits = 0;
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-edits'),
      onEdit: () => {
        edits += 1;
      },
    });
    await pet.send({ id: null, text: 'Update the map', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'assistant',
      message: { id: 'a', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.md' } }] },
    });
    child.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '# A' }] } });
    await tick();
    assert.equal(edits, 0);
    child.feed({
      type: 'assistant',
      message: {
        id: 'b',
        content: [
          { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'a.md', old_string: 'A', new_string: 'B' } },
        ],
      },
    });
    child.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } });
    child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    assert.equal(edits, 1);
  });
});

describe('the pet session', () => {
  it('starts one live claude, sends the message with the view and files, and reads the answer', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const attach = checkAttach({
      view: 'codebase',
      title: 'Architecture · docs',
      lines: ['3 files'],
      files: ['a.md', '../x'],
    });
    const { id } = await pet.send({ id: null, text: 'What is this?', attach, settings: { model: 'haiku' } });
    assert.equal(calls.length, 1);
    const { argv, child } = calls[0];
    assert.equal(argv[argv.indexOf('--model') + 1], 'haiku');
    assert.equal(argv[argv.indexOf('--permission-prompt-tool') + 1], 'stdio');
    await tick();
    const sent = child.written[0].message.content[0].text;
    assert.match(sent, /THE OWNER IS ON: Architecture · docs/u);
    assert.match(sent, /--- a\.md ---\n# A/u);
    assert.doesNotMatch(sent, /\.\.\/x/u);
    child.feed({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'A doc.' }] } });
    child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    const seen = await pet.view({ id, since: -1 });
    assert.deepEqual(
      seen.changed.map(([at, item]) => [at, item.kind]),
      [
        [0, 'you'],
        [1, 'say'],
      ],
    );
    assert.deepEqual(
      seen.changed[0][1].attach.map((a) => a.kind),
      ['view', 'files'],
    );
    assert.equal(seen.total, 2);
    assert.deepEqual((await pet.view({ id, since: seen.seq, wait: 0 })).changed, []);
    assert.equal(seen.settings.provider, 'claude');
    assert.equal(seen.meta.busy, false);
    assert.equal(pet.list()[0].id, id);
    pet.close();
  });

  it('lists a chat as soon as its first message is in, as busy while the agent works', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-listed'),
    });
    const { id } = await pet.send({ id: null, text: 'hello', attach: checkAttach({}), settings: {} });
    assert.deepEqual(
      pet.list().map((entry) => [entry.id, entry.busy]),
      [[id, true]],
    );
    calls[0].child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    assert.equal(pet.list()[0].busy, false);
    pet.close();
  });

  it('answers an approval on stdin, and sends a second message to the working agent as steering', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'Write it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'control_request',
      request_id: 'r1',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Write',
        input: { file_path: 'b' },
        permission_suggestions: [{ type: 'setMode' }],
      },
    });
    await tick();
    await pet.send({ id, text: 'not that file', attach: checkAttach({}) });
    await tick();
    assert.equal(calls.length, 1);
    assert.match(child.written.at(-1).message.content[0].text, /MESSAGE OF THE OWNER:\nnot that file$/u);
    const steered = await pet.view({ id, since: -1 });
    assert.equal(steered.changed.at(-1)[1].steer, true);
    pet.answer({ id, ask: 'r1', choice: 'always' });
    await tick();
    const reply = child.written.at(-1).response;
    assert.equal(reply.request_id, 'r1');
    assert.deepEqual(reply.response.updatedPermissions, [{ type: 'setMode' }]);
    assert.throws(() => pet.answer({ id, ask: 'r1', choice: 'yes' }), { status: 409 });
    pet.close();
  });

  it('wakes a waiting reader when the thread changes', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'hi', attach: checkAttach({}), settings: {} });
    const now = await pet.view({ id, since: -1 });
    const waiting = pet.view({ id, since: now.seq, wait: 2000 });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    const woke = await waiting;
    assert.equal(woke.meta.busy, false);
    pet.close();
  });

  it('restarts with resume on an effort change, and switches the model in place', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'hi', attach: checkAttach({}), settings: {} });
    calls[0].child.feed({ type: 'system', subtype: 'init', session_id: 's-1' });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    pet.set({ id, model: 'opus' });
    await tick();
    assert.equal(calls[0].child.written.at(-1).request.subtype, 'set_model');
    pet.set({ id, effort: 'high' });
    await pet.send({ id, text: 'again', attach: checkAttach({}) });
    assert.equal(calls.length, 2);
    const argv = calls[1].argv;
    assert.equal(argv[argv.indexOf('--resume') + 1], 's-1');
    assert.equal(argv[argv.indexOf('--effort') + 1], 'high');
    assert.equal(argv[argv.indexOf('--model') + 1], 'opus');
    pet.close();
  });
});

describe('the pet session, what a message can carry', () => {
  it('runs a skill as a command, with the context after it', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const attach = checkAttach({ title: 'Health' });
    const { id } = await pet.send({ id: null, text: 'the login', attach, settings: {}, skill: 'tdd' });
    await tick();
    const sent = calls[0].child.written[0].message.content[0].text;
    assert.match(sent, /^\/tdd the login\n\nCONTEXT FROM THE WEB UI:\n\nTHE OWNER IS ON: Health$/u);
    const seen = await pet.view({ id });
    assert.deepEqual(seen.changed[0][1].attach.at(-1), { kind: 'skill', label: '/tdd' });
    pet.close();
  });

  it('sends a picture and a PDF as blocks, a text file and a paste in the text, and keeps the files', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const uploads = checkUploads([
      { name: 'shot.png', type: 'image/png', data: b64('png-bytes') },
      { name: 'spec.pdf', type: 'application/pdf', data: b64('%PDF-1.4') },
      { name: 'notes.txt', type: 'text/plain', data: b64('line one\nline two') },
    ]);
    const pastes = checkPastes([{ text: 'a\nb\nc' }]);
    const mentions = checkMentions(root, ['a.md', '../out']);
    const { id } = await pet.send({ id: null, text: 'Look', attach: checkAttach({}), uploads, pastes, mentions });
    await tick();
    const { content } = calls[0].child.written[0].message;
    assert.deepEqual(
      content.map((block) => [block.type, block.source?.media_type ?? null]),
      [
        ['text', null],
        ['image', 'image/png'],
        ['document', 'application/pdf'],
      ],
    );
    assert.match(content[0].text, /FILE FROM THE OWNER: notes\.txt\n```\nline one\nline two\n```/u);
    assert.match(content[0].text, /PASTED TEXT FROM THE OWNER: Pasted text 1\n```\na\nb\nc\n```/u);
    assert.match(content[0].text, /THE OWNER ATTACHED: shot\.png, spec\.pdf/u);
    assert.match(content[0].text, /FILES THE OWNER POINTS AT \(read them\): a\.md\n/u);
    const labels = (await pet.view({ id })).changed[0][1].attach;
    assert.deepEqual(
      labels.map((label) => label.kind),
      ['image', 'file', 'file', 'paste', 'mention'],
    );
    assert.equal(labels.at(-2).label, '3 pasted lines');
    const stored = decodeURIComponent(labels[0].src.split('name=')[1]);
    assert.equal(readFileSync(path.join(root, 'pet', 'uploads', id, stored), 'utf8'), 'png-bytes');
    pet.close();
  });

  it('shows the exact text before it is sent, part by part', async () => {
    const pet = sessions(fakeSpawn().spawn);
    const attach = checkAttach({ title: 'UI', lines: ['12 rules'], files: ['a.md'] });
    const seen = await pet.preview({ id: null, text: 'Hi', attach, settings: {} });
    assert.deepEqual(
      seen.parts.map((part) => part.label),
      ['The page you are on', 'What the page shows', 'Files of the page', 'Your message'],
    );
    assert.equal(seen.chars, seen.text.length);
    assert.match(seen.text, /MESSAGE OF THE OWNER:\nHi$/u);
  });
});

describe('the pet session, tasks and providers', () => {
  it('stops a background task with a control request', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'run it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({ type: 'system', subtype: 'task_started', task_id: 'k1', task_type: 'local_bash', description: 'dev' });
    child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    pet.stopTask({ id, task: 'k1' });
    await tick();
    assert.deepEqual(child.written.at(-1).request, { subtype: 'stop_task', task_id: 'k1' });
    assert.equal((await pet.view({ id })).meta.tasks[0].state, 'stopping');
    assert.throws(() => pet.stopTask({ id, task: 'k1' }), { status: 409 });
    pet.close();
  });

  it('reads the output of a background command while it runs, from the file the agent named', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const out = path.join(root, 'k2.output');
    writeFileSync(out, 'listening on 3000\n');
    const { id } = await pet.send({ id: null, text: 'run it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'assistant',
      message: { id: 'a', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm run dev' } }] },
    });
    child.feed({
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: `Command running in background with ID: k2. Output is being written to: ${out}`,
          },
        ],
      },
      tool_use_result: { stdout: '', stderr: '', backgroundTaskId: 'k2' },
    });
    await tick();
    await assert.rejects(pet.taskOutput({ id, task: 'k2' }), { status: 404 });
    child.feed({
      type: 'system',
      subtype: 'task_started',
      task_id: 'k2',
      task_type: 'local_bash',
      description: 'dev',
      tool_use_id: 't1',
    });
    await tick();
    const running = await pet.taskOutput({ id, task: 'k2' });
    assert.equal(running.state, 'run');
    assert.equal(running.text, 'listening on 3000\n');
    pet.close();
  });

  it('runs Antigravity one turn per process, plan only by default, and reads its events', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      agyBin: 'agy',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-agy'),
    });
    const settings = { provider: 'antigravity' };
    const { id } = await pet.send({ id: null, text: 'What is a.md?', attach: checkAttach({}), settings, skill: 'tdd' });
    await tick();
    const { bin, argv, child } = calls[0];
    assert.equal(bin, 'agy');
    assert.equal(argv[argv.indexOf('--model') + 1], 'gemini-4-neon');
    assert.equal(argv.includes('--dangerously-skip-permissions'), false);
    assert.match(argv[argv.indexOf('--settings') + 1], /write_file\(\*\)/u);
    assert.match(child.written[0].message.content, /^You are the Delamain agent/u);
    assert.match(child.written[0].message.content, /MESSAGE OF THE OWNER:\nWhat is a\.md\?$/u);
    await assert.rejects(pet.send({ id, text: 'again', attach: checkAttach({}) }), { status: 409 });
    const step = (rest) => child.feed({ event: 'step_update', step_update: { conversation_id: 'c1', ...rest } });
    child.feed({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon', tools: ['read_file'] } });
    const info = { name: 'read_file', parameters: { Path: path.join(root, 'a.md') } };
    step({ step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: info });
    step({ step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: info });
    step({ step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'A doc.' });
    step({ step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: '\n' });
    child.feed({ event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: 'A doc.\n' } });
    await tick();
    const seen = await pet.view({ id });
    assert.deepEqual(
      seen.changed.map(([, item]) => item.kind),
      ['you', 'work', 'say'],
    );
    assert.equal(seen.changed[1][1].steps[0].title, 'Read a.md');
    assert.deepEqual([seen.meta.provider, seen.meta.session, seen.meta.busy], ['antigravity', 'c1', false]);
    child.emit('close');
    await pet.send({ id, text: 'And b?', attach: checkAttach({}) });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].argv[calls[1].argv.indexOf('--conversation') + 1], 'c1');
    pet.set({ id, mode: 'auto', model: 'opus' });
    assert.deepEqual(
      [(await pet.view({ id })).settings.mode, (await pet.view({ id })).settings.model],
      ['auto', 'gemini-4-neon'],
    );
    pet.close();
  });

  it('moves to another provider in a new chat that starts with a summary of the old one', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      agyBin: 'agy',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-move'),
    });
    const { id } = await pet.send({ id: null, text: 'Rename the map', attach: checkAttach({}), settings: {} });
    calls[0].child.feed({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Renamed.' }] } });
    await tick();
    assert.throws(() => pet.moveTo({ id, settings: { provider: 'antigravity' } }), { status: 409 });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    const moved = pet.moveTo({ id, settings: { provider: 'antigravity' } });
    assert.notEqual(moved.id, id);
    const fresh = await pet.view({ id: moved.id });
    assert.equal(fresh.settings.provider, 'antigravity');
    assert.match(fresh.changed[0][1].text, /^A new chat with Antigravity\./u);
    await pet.send({ id: moved.id, text: 'Go on', attach: checkAttach({}) });
    await tick();
    const sent = calls[1].child.written[0].message.content;
    assert.match(sent, /A SUMMARY OF THE CHAT BEFORE THIS ONE:\nThe owner talked with Claude Code before/u);
    assert.match(sent, /OWNER: Rename the map\nAGENT: Renamed\./u);
    assert.deepEqual(
      pet.list().map((entry) => entry.provider),
      ['antigravity', 'claude'],
    );
    pet.close();
  });
});

describe('the pet prompt', () => {
  it('keeps files inside the repo', async () => {
    assert.equal(inRoot(root, '../etc'), null);
    assert.equal(inRoot(root, 'a.md').rel, 'a.md');
    const files = await readFiles(root, ['a.md', 'missing.md']);
    assert.deepEqual(files, { read: [{ path: 'a.md', text: '# A', cut: false }], listed: [] });
  });

  it('puts the message last', () => {
    const text = petMessage({ text: 'Hi', attach: checkAttach({ title: 'UI' }) });
    assert.equal(text, 'THE OWNER IS ON: UI\n\nMESSAGE OF THE OWNER:\nHi');
  });

  it('allows its own tools and resumes a known session', () => {
    const argv = petArgs({
      settings: { model: 'sonnet', effort: 'low', mode: 'plan' },
      session: 's',
      allow: ['Bash(ls)'],
    });
    assert.deepEqual(JSON.parse(argv[argv.indexOf('--settings') + 1]).permissions.allow, [
      'Bash(ls)',
      'mcp__swarm-home__show',
      'mcp__swarm-home__propose',
      'mcp__swarm-home__findings',
      'mcp__swarm-home__accept_findings',
      'mcp__swarm-home__reopen_findings',
    ]);
    assert.equal(argv[argv.indexOf('--resume') + 1], 's');
  });

  it('denies with a reason', () => {
    const line = JSON.parse(answerLine('r', 'no', { input: {}, suggestions: [] }));
    assert.equal(line.response.response.behavior, 'deny');
  });
});
