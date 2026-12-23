import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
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
      seen.items.map((i) => i.kind),
      ['you', 'say'],
    );
    assert.deepEqual(
      seen.items[0].attach.map((a) => a.kind),
      ['view', 'files'],
    );
    assert.equal(seen.meta.busy, false);
    assert.equal(pet.list()[0].id, id);
    pet.close();
  });

  it('answers an approval on stdin and refuses a second message while busy', async () => {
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
    await assert.rejects(pet.send({ id, text: 'again', attach: checkAttach({}) }), { status: 409 });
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
