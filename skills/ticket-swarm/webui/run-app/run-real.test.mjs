import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { terminalSettings } from '../terminal/terminal-access.mjs';
import { terminalHost } from '../terminal/terminal-host.mjs';
import { findProfiles } from '../terminal/terminal-profiles.mjs';
import { answers, freePort } from './run-address.mjs';
import { processes, stopTree, treeOf } from './run-tree.mjs';
import { readTrees } from './run-trees.mjs';

const PARENT = `
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => null, 1000)'], { stdio: 'ignore' });
require('node:fs').writeFileSync('child.txt', String(child.pid));
process.on('SIGINT', () => null);
const server = require('node:http').createServer((req, res) => res.end('hi'));
server.listen(0, '127.0.0.1', () => console.log('ready on http://localhost:' + server.address().port + '/'));
`;

const start = () => spawn(process.execPath, ['-e', 'setInterval(() => null, 1000)'], { stdio: 'ignore' });

const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function until(find, what) {
  for await (const wait of Array.from({ length: 1200 }, () => 25)) {
    const found = find();
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error(`${what} did not come.`);
}

function folder(t) {
  const made = mkdtempSync(path.join(tmpdir(), 'run-real-'));
  t.after(() => removeLater(made));
  return made;
}

const usual = (await findProfiles()).filter(({ kind }) => kind !== 'wsl');

for (const profile of usual) {
  test(`${profile.name}: a real server starts, answers, stops with its children, and a crash keeps its code`, async (t) => {
    const root = folder(t);
    writeFileSync(path.join(root, 'app.cjs'), PARENT);
    const host = terminalHost({
      root,
      home: root,
      settings: terminalSettings(root),
      pairs: { count: () => 1 },
      recheck: () => null,
      profiles: async () => [profile],
    });
    t.after(host.close);
    const heard = [];
    const client = { id: 'test', remote: false, send: (message) => heard.push(structuredClone(message)) };
    host.join(client);
    const say = (message) => host.take(client, message);
    const run = () => heard.findLast((one) => one.t === 'runs')?.runs.at(-1);
    const add = async (command) => {
      await say({ t: 'run-save', app: { name: 'App', command } });
      const { app } = heard.findLast((one) => one.t === 'run-saved');
      await say({ t: 'run-start', app, tree: 'main' });
    };
    await add('node app.cjs');
    const on = await until(() => run()?.address && run(), 'The address');
    assert.equal(await (await fetch(on.address.url)).text(), 'hi');
    const child = Number(readFileSync(path.join(root, 'child.txt'), 'utf8'));
    assert.equal(alive(child), true);
    await say({ t: 'run-stop', key: on.key });
    assert.deepEqual([run().state, alive(child)], ['off', false]);
    await add('node -e "process.exit(3)"');
    const bad = await until(() => run().state === 'bad' && run(), 'The crash');
    assert.equal(bad.code, 3);
  });
}

test('only the tree of the given process is ended, not one beside it', async (t) => {
  const [mine, other] = [start(), start()];
  t.after(() => other.kill());
  assert.equal(
    treeOf(mine.pid, await processes()).some(({ pid }) => pid === other.pid),
    false,
  );
  await stopTree({ pid: mine.pid, graceMs: 200 });
  assert.deepEqual([alive(mine.pid), alive(other.pid)], [false, true]);
});

test('a process that took the number of an old parent is not in its tree', () => {
  const list = [
    { pid: 10, parent: 1, group: 0, born: '500' },
    { pid: 11, parent: 10, group: 0, born: '600' },
    { pid: 12, parent: 10, group: 0, born: '100' },
  ];
  assert.deepEqual(
    treeOf(10, list).map(({ pid }) => pid),
    [10, 11],
  );
});

test('a taken port is passed over, and answers only while something listens', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  assert.equal(await answers(port), true);
  assert.notEqual(await freePort(port), port);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await answers(port), false);
});

test('the worktrees of the repo are named by their branch, and the open folder is the checkout', (t) => {
  const [root, other] = [folder(t), folder(t)];
  const text = `worktree ${root}\nHEAD aaaaaaaaaa\nbranch refs/heads/trunk\n\nworktree ${other}\nHEAD bbbbbbbbbbbb\ndetached\n\nworktree /gone\nHEAD cc\nbranch refs/heads/x\n`;
  assert.deepEqual(
    readTrees(text, root).map(({ id, branch }) => [id === 'main', branch]),
    [
      [true, 'trunk'],
      [false, 'bbbbbbbb'],
    ],
  );
});

test('a repo that is opened at a folder inside it runs the same folder of the other worktrees', (t) => {
  const [top, other] = [folder(t), folder(t)];
  mkdirSync(path.join(top, 'site'));
  const text = `worktree ${top}\nHEAD aa\nbranch refs/heads/trunk\n\nworktree ${other}\nHEAD bb\nbranch refs/heads/x\n`;
  const [mine, agent] = readTrees(text, path.join(top, 'site'));
  assert.deepEqual([mine.branch, agent.branch, path.basename(agent.folder)], ['trunk', 'x', 'site']);
});
