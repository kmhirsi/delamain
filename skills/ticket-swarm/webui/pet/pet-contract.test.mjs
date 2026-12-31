import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { checkAttach } from './pet-prompt.mjs';
import { petSessions } from './pet-session.mjs';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const tick = () => new Promise((r) => setTimeout(r, 10));
const role = { plan: 'p1', lens: 'code' };

function fakeSpawn() {
  const calls = [];
  const spawn = (bin, argv) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      written: [],
      kill: () => {},
    });
    child.stdin.on('data', (d) =>
      child.written.push(
        ...String(d)
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l)),
      ),
    );
    child.feed = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    calls.push({ bin, argv, child });
    return child;
  };
  return { spawn, calls };
}

function fakeAgents() {
  const log = [];
  const drawing = Promise.withResolvers();
  return {
    log,
    drawing,
    roleOf: (given) => given ?? null,
    nameOf: ({ lens }) => `View ${lens}`,
    settingsOf: () => ({ provider: 'claude', model: 'opus' }),
    serverOf: ({ plan, lens }) => ['server.mjs', plan, lens],
    dirsOf: () => ['/drawings'],
    systemOf: ({ lens }) => `You hold ${lens}.`,
    contextOf: (_role, seen) => ({
      parts: seen.own ? [] : [{ label: 'This view of the contract', lines: ['THE CONTRACT NOW'] }],
      seen: { own: 'h1' },
    }),
    newsOf: () => [],
    spent: (_role, usd) => log.push(['spent', usd]),
    offer: (_role, input) => ({ state: 'open', title: input.title, lines: [], unread: [] }),
    accept: (_role, { input, ask, reads }) => {
      log.push(['accept', input.title, ask, [...reads]]);
      return { state: 'accepted', planRev: 7 };
    },
    undo: (_role, rev) => {
      log.push(['undo', rev]);
      return { state: 'undone' };
    },
    draw: () => drawing.promise,
  };
}

function open(more = {}) {
  const root = more.root ?? mkdtempSync(path.join(tmpdir(), 'pet-role-'));
  made.push(root);
  const { spawn, calls } = fakeSpawn();
  const agents = fakeAgents();
  const dir = path.join(root, 'pet');
  const pet = petSessions({
    root,
    spawn,
    bin: 'claude',
    passport: () => Promise.reject(new Error('none')),
    dir,
    agents,
  });
  const say = (text) => pet.send({ role, text, attach: checkAttach({}), settings: {} });
  const items = async (kind) =>
    (await pet.view({ role, since: -1 })).changed.map(([, item]) => item).filter((item) => item.kind === kind);
  return { root, pet, calls, agents, dir, say, items };
}

const use = (id, name, input) => ({
  type: 'assistant',
  message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] },
});
const change = (id, title) => use(id, 'mcp__swarm-home__propose_change', { title });
const done = { type: 'result', total_cost_usd: 0.02 };

test('a view of the contract has one chat, there before its first message', async () => {
  const { pet, say, calls, dir } = open();
  assert.deepEqual((await pet.view({ role, since: -1 })).changed, []);
  assert.equal((await say('Why this file?')).id, 'p1-code');
  assert.equal((await say('And that one?')).id, 'p1-code');
  assert.equal(calls.length, 1, 'one process for the chat');
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'p1-code.json'), 'utf8')).role, role);
  assert.deepEqual(
    pet.list().map((row) => [row.id, row.title, row.role]),
    [['p1-code', 'View code', role]],
  );
});

test('its agent has its own words and tools, and no tool that writes a file', async () => {
  const { say, calls } = open();
  await say('Hello');
  const { argv } = calls[0];
  const after1 = (flag) => argv[argv.indexOf(flag) + 1];
  assert.equal(after1('--model'), 'opus');
  assert.equal(after1('--append-system-prompt'), 'You hold code.');
  assert.equal(after1('--add-dir'), '/drawings');
  assert.deepEqual(JSON.parse(after1('--mcp-config')).mcpServers['swarm-home'].args, ['server.mjs', 'p1', 'code']);
  const { allow, deny } = JSON.parse(after1('--settings')).permissions;
  assert.ok(allow.includes('mcp__swarm-home__propose_change'));
  assert.ok(!allow.includes('mcp__swarm-home__draw_screen'), 'only UI draws');
  assert.ok(['Edit', 'Write'].every((tool) => deny.includes(tool)));
});

test('the contract goes with the first message and not with the second', async () => {
  const { say, calls } = open();
  await say('One');
  calls[0].child.feed(done);
  await tick();
  await say('Two');
  await tick();
  const told = calls[0].child.written.filter((line) => line.type === 'user').map((line) => JSON.stringify(line));
  assert.match(told[0], /THE CONTRACT NOW/u);
  assert.doesNotMatch(told[1], /THE CONTRACT NOW/u);
});

test('an answer changes nothing, a change waits for the owner, and a newer one replaces it', async () => {
  const { pet, say, calls, agents, items } = open();
  await say('Read b as well');
  const { child } = calls[0];
  child.feed(use('r1', 'Read', { file_path: 'src/b.mjs' }));
  child.feed(change('c1', 'Also reads b'));
  child.feed(change('c2', 'Reads b and c'));
  child.feed(done);
  await tick();
  assert.deepEqual(
    (await items('change')).map((one) => one.state),
    ['replaced', 'open'],
  );
  assert.deepEqual(agents.log, [['spent', 0.02]]);
  const [old, now] = await items('change');
  assert.throws(() => pet.changes.accept({ chat: 'p1-code', id: old.id }), /replaced/u);
  pet.changes.accept({ chat: 'p1-code', id: now.id });
  assert.deepEqual(agents.log.at(-1), ['accept', 'Reads b and c', 'Read b as well', ['src/b.mjs']]);
  assert.equal((await items('change'))[1].state, 'accepted');
  pet.changes.undo({ chat: 'p1-code', id: now.id });
  assert.deepEqual(agents.log.at(-1), ['undo', 7]);
  assert.throws(() => pet.changes.undo({ chat: 'p1-code', id: now.id }), /can be undone/u);
});

test('an agent that acts alone puts its change in at once, and still asks before a command', async () => {
  const { pet, say, calls, agents, items } = open();
  await say('Hello');
  pet.set({ id: 'p1-code', mode: 'auto' });
  calls[0].child.feed(change('c1', 'Also reads b'));
  await tick();
  assert.equal((await items('change'))[0].state, 'accepted');
  assert.equal(agents.log.at(-1)[0], 'accept');
  await tick();
  assert.ok(!calls[0].child.written.some((line) => line.request?.subtype === 'set_permission_mode'));
});

test('a drawing goes on after the answer, and one cut off by a restart says so', async () => {
  const one = open();
  await one.say('Larger title');
  one.calls[0].child.feed(use('d1', 'mcp__swarm-home__draw_screen', { screen: 'list', ask: 'Larger title' }));
  one.calls[0].child.feed(done);
  await tick();
  assert.equal((await one.items('drawing'))[0].state, 'drawing');
  const two = open({ root: one.root });
  const [cut] = await two.items('drawing');
  assert.equal(cut.state, 'failed');
  assert.match(cut.error, /closed/u);
  one.agents.drawing.resolve({ state: 'drawn', version: 3, screen: 'list', title: 'The list' });
  await tick();
  assert.deepEqual(
    (await one.items('drawing')).map((item) => [item.state, item.version]),
    [['drawn', 3]],
  );
});
