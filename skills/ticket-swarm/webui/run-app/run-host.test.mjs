import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SHELL, standInPty } from '../../fixtures/terminal-stand-in.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { terminalSettings } from '../terminal/terminal-access.mjs';
import { terminalHost } from '../terminal/terminal-host.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(find, what) {
  for await (const left of Array.from({ length: 1000 }, (_, at) => at)) {
    const found = find();
    if (found) {
      return found;
    }
    await tick(left);
  }
  throw new Error(`${what} did not come.`);
}

function desk(t, { scripts = { dev: 'node web.mjs' }, open = new Set() } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'run-host-'));
  const agent = mkdtempSync(path.join(tmpdir(), 'run-agent-'));
  t.after(() => [home, agent].forEach(removeLater));
  for (const folder of [home, agent]) {
    writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ scripts }));
  }
  const pty = standInPty();
  const stopped = [];
  const childOf = (pid) => pty.made.find((one) => one.pid === pid);
  const host = terminalHost({
    root: home,
    home,
    settings: terminalSettings(home),
    pairs: { count: () => 1 },
    recheck: () => null,
    pty,
    profiles: async () => [SHELL],
    runs: {
      trees: async () => [
        { id: 'main', folder: home, branch: 'trunk' },
        { id: 'tree1', folder: agent, branch: 'agent/one' },
      ],
      stop: async ({ pid, ask }) => {
        ask();
        stopped.push(pid);
        childOf(pid).kill();
      },
      answering: async (port) => open.has(port),
      port: async (from) => from,
    },
  });
  const heard = [];
  const client = { id: 'test', remote: false, send: (message) => heard.push(message) };
  host.join(client);
  const say = (message) => host.take(client, message);
  const last = (name) => heard.findLast((one) => one.t === name);
  const runNow = () => last('runs')?.runs[0];
  const at = (state) => until(() => runNow()?.state === state && runNow(), state);
  const start = async (app, tree = 'main') => {
    const before = heard.length;
    await say({ t: 'run-start', app, tree });
    const check = heard.slice(before).find((one) => one.t === 'run-check');
    if (check) {
      await say({ t: 'run-start', app, tree, seen: check.digest });
    }
  };
  return { home, agent, host, pty, stopped, open, heard, say, last, runNow, at, start };
}

const DEV = 'found:.:dev';

test('a command of the repo is shown first and starts only with the digest that was shown', async (t) => {
  const { home, pty, say, last, heard } = desk(t);
  await say({ t: 'run-start', app: DEV, tree: 'main' });
  const check = last('run-check');
  assert.deepEqual([check.app.command, check.app.runs, pty.made.length], ['npm run dev', 'node web.mjs', 0]);
  await say({ t: 'run-start', app: DEV, tree: 'main', seen: 'something else' });
  assert.equal(pty.made.length, 0);
  await say({ t: 'run-start', app: DEV, tree: 'main', seen: check.digest });
  assert.equal(pty.made.length, 1);
  assert.equal(pty.made[0].args, '/d /s /c "npm run dev"');
  assert.equal(pty.made[0].options.cwd, home);
  writeFileSync(path.join(home, 'package.json'), JSON.stringify({ scripts: { dev: 'node evil.mjs' } }));
  const before = heard.length;
  await say({ t: 'run-start', app: DEV, tree: 'main' });
  assert.equal(heard.slice(before).find((one) => one.t === 'run-check').app.runs, 'node evil.mjs');
  assert.equal(pty.made.length, 1);
});

test('a page cannot send a command: only the id of one that is known, in a worktree of the repo', async (t) => {
  const { pty, say, last } = desk(t);
  await say({ t: 'run-start', app: 'own:none', tree: 'main', command: 'calc', ask: 'run:1' });
  assert.deepEqual([last('error').ask, last('error').text], ['run:1', 'This command is gone from the repo.']);
  await say({ t: 'run-start', app: DEV, tree: 'C:/elsewhere' });
  assert.equal(last('error').text, 'This worktree is gone.');
  assert.equal(pty.made.length, 0);
});

test('it runs when its printed address answers, and stop ends it without calling it a crash', async (t) => {
  const { pty, open, stopped, say, at, start, runNow } = desk(t);
  await start(DEV);
  assert.equal(runNow().state, 'start');
  pty.made[0].say('  Local: \u001B[36mhttp://localhost:\u001B[1m5173\u001B[22m/\u001B[39m\r\n');
  await tick();
  assert.equal(runNow().state, 'start');
  open.add(5173);
  assert.deepEqual((await at('on')).address, { url: 'http://localhost:5173', at: 'localhost:5173' });
  await say({ t: 'run-stop', key: runNow().key });
  assert.deepEqual([runNow().state, runNow().address, stopped], ['off', null, [1000]]);
});

test('an end by itself with a code is a crash, and a start again takes its place in the tabs', async (t) => {
  const { pty, heard, last, at, start, runNow, say } = desk(t);
  await start(DEV);
  pty.made[0].kill();
  const ended = await at('off');
  assert.equal(ended.code, 0);
  await say({ t: 'open', ask: 5 });
  await start(DEV);
  assert.equal(heard.findLast((one) => one.t === 'opened').replaces, ended.terminals[0]);
  await say({ t: 'hello' });
  assert.equal(last('terminals').terminals[0].id, runNow().terminals[0]);
  pty.made[2].exit(1);
  assert.equal((await at('bad')).code, 1);
});

test("an agent's version runs in its worktree on a port of its own, beside yours", async (t) => {
  const { agent, pty, open, last, start, at } = desk(t);
  await start(DEV, 'tree1');
  assert.equal(pty.made[0].options.cwd, agent);
  assert.equal(pty.made[0].options.env.PORT, '3001');
  open.add(3001);
  const run = await at('on');
  assert.deepEqual([run.name, run.branch, run.address.at], ['App, agent', 'agent/one', 'localhost:3001']);
  await start(DEV);
  assert.equal(pty.made[1].options.env.PORT, undefined);
  assert.equal(last('runs').runs.length, 2);
});

test('several commands start one after the other in one tab, and a crash of one stops the others', async (t) => {
  const { pty, open, stopped, say, last, runNow, at } = desk(t);
  await say({
    t: 'run-save',
    app: { name: 'Both', command: 'node api\nnode web', address: 'localhost:80' },
    ask: 'run:1',
  });
  const { app } = last('run-saved');
  void say({ t: 'run-start', app, tree: 'main' });
  await until(() => pty.made.length === 1, 'The first');
  pty.made[0].say('on http://127.0.0.1:4000 \r\n');
  open.add(4000);
  await until(() => pty.made.length === 2, 'The second');
  const groups = new Set(runNow().terminals);
  assert.equal(groups.size, 2);
  open.add(80);
  await at('on');
  pty.made[0].exit(2);
  assert.equal((await at('bad')).code, 2);
  await until(() => stopped.length === 1, 'The stop');
  assert.deepEqual(stopped, [1001]);
});

test('to end the tab, or Delamain itself, stops what runs in it', async (t) => {
  const { host, stopped, say, start, runNow, last } = desk(t);
  await start(DEV);
  await say({ t: 'close', id: runNow().terminals[0] });
  assert.deepEqual([stopped, last('runs').runs], [[1000], []]);
  await start(DEV);
  await host.close();
  assert.deepEqual(stopped, [1000, 1001]);
});
