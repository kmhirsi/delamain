import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { acquire, withLock } from './lock.mjs';
import { commonDir } from './lockrecord.mjs';
import { loopWhile } from './loop-while.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'swarm-lock-test-'));

test('waiters take the lock in arrival order', async () => {
  const root = tmp();
  const dir = path.join(root, 'x.lock');
  try {
    await acquire(dir, 'x', { pollMs: 5 });
    const order = [];
    const waits = [];
    for await (const id of ['a', 'b', 'c']) {
      waits.push(
        acquire(dir, 'x', { pollMs: 5 }).then(async () => {
          order.push(id);
          await sleep(15);
          rmSync(dir, { recursive: true, force: true });
        }),
      );
      await sleep(3); // each waiter arrives in a later ms
    }
    rmSync(dir, { recursive: true, force: true });
    await Promise.all(waits);
    assert.deepEqual(order, ['a', 'b', 'c']);
    assert.deepEqual(readdirSync(`${dir}.q`), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a dead waiter at the head of the queue does not block the lock', async () => {
  const root = tmp();
  const dir = path.join(root, 'y.lock');
  try {
    mkdirSync(`${dir}.q`);
    writeFileSync(path.join(`${dir}.q`, '000000000000001-999999999-0'), ''); // pid that does not run
    await acquire(dir, 'y', { pollMs: 5 });
    assert.deepEqual(readdirSync(`${dir}.q`), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The record of the lock waits: `.claude/swarm/locks.jsonl` and `lock-wait/<pid>.json` of the main checkout.

const SWARM = path.join(import.meta.dirname, '..', 'swarm.mjs');

/** A git repo (`main`) with a linked worktree of each name in `names`, all removed after the test. */
function checkout(t, ...names) {
  const root = tmp();
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const main = path.join(root, 'main');
  mkdirSync(main);
  const git = (...args) => {
    const config = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=none'];
    execFileSync('git', [...config, ...args], { cwd: main, stdio: 'pipe' });
  };
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  const trees = names.map((name) => {
    const dir = path.join(root, name);
    git('worktree', 'add', '-q', '-b', `b-${name}`, dir);
    return dir;
  });
  const swarm = path.join(main, '.claude', 'swarm');
  return { main, trees, swarm };
}

const records = (swarm) =>
  readFileSync(path.join(swarm, 'locks.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

const waitFiles = (swarm) => {
  const dir = path.join(swarm, 'lock-wait');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
};

/** Run `swarm.mjs lock <flags> -- node -e "process.exit(<code>)"` in `cwd`. */
function lockRun(cwd, { name, flags = [], code = 0 }) {
  const command = `node -e "process.exit(${code})"`;
  const child = spawn(process.execPath, [SWARM, 'lock', '--name', name, ...flags, '--', command], {
    cwd,
    stdio: 'ignore',
    windowsHide: true,
  });
  const done = new Promise((resolve) => {
    child.on('close', resolve);
  });
  return { pid: child.pid, done, kill: () => child.kill() };
}

test('the second of two calls records the wait for the first, which records none', async (t) => {
  const { main, swarm } = checkout(t);
  const held = Promise.withResolvers();
  const first = withLock(
    'two',
    async () => {
      held.resolve();
      await sleep(2500);
    },
    { cwd: main },
  );
  await held.promise;
  await Promise.all([first, withLock('two', () => {}, { cwd: main })]);
  const [a, b] = records(swarm);
  assert.equal(records(swarm).length, 2);
  assert.equal(a.name, 'two');
  assert.ok(a.waitedMs < 1000, `the first waited ${a.waitedMs}`);
  assert.ok(a.heldMs >= 2400, `the first held ${a.heldMs}`);
  assert.ok(b.waitedMs >= 2400, `the second waited ${b.waitedMs}`);
  // The second runs nothing, but a loaded machine (a full suite in parallel) can take over a second to record it.
  assert.ok(b.heldMs < a.heldMs - 500, `the second held ${b.heldMs}, the first ${a.heldMs}`);
  assert.ok(!Number.isNaN(new Date(a.t).getTime()), 'the record has a time');
});

test('a call from a worktree records in the main checkout, with the ticket and role of the worktree', async (t) => {
  const { main, trees, swarm } = checkout(t, 't160-tester', 'p200-catchup', 'other');
  for await (const cwd of [...trees, main]) {
    assert.equal(await lockRun(cwd, { name: 'wt' }).done, 0);
  }
  const seen = records(swarm).map(({ name, ticket, by, role }) => ({ name, ticket, by, role }));
  assert.deepEqual(seen, [
    { name: 'wt', ticket: 160, by: 'agent', role: 'tester' },
    { name: 'wt', ticket: 200, by: 'agent', role: 'catchup' },
    { name: 'wt', ticket: null, by: 'agent', role: null },
    { name: 'wt', ticket: null, by: 'agent', role: null },
  ]);
  assert.match(records(swarm)[0].cmd, /process\.exit\(0\)/u);
  for (const dir of trees) {
    assert.ok(!existsSync(path.join(dir, '.claude', 'swarm', 'locks.jsonl')), `no record in ${dir}`);
  }
});

test('each spelling of the repo path names the same lock', (t) => {
  const { main, trees } = checkout(t, 't160-coder');
  const link = path.join(path.dirname(main), 'link');
  symlinkSync(main, link, 'junction'); // a symlink off Windows
  assert.equal(commonDir(link), commonDir(main));
  assert.equal(commonDir(trees[0]), commonDir(main));
});

test('the runner gives its ticket with --ticket and --by', async (t) => {
  const { main, swarm } = checkout(t);
  assert.equal(await lockRun(main, { name: 'by', flags: ['--ticket', '7', '--by', 'runner'] }).done, 0);
  const [record] = records(swarm);
  assert.equal(record.ticket, 7);
  assert.equal(record.by, 'runner');
});

test('the wait file exists only while the call waits', async (t) => {
  const { main, trees, swarm } = checkout(t, 't160-coder');
  let waiter;
  t.after(() => waiter?.kill());
  await withLock(
    'wait',
    async () => {
      assert.deepEqual(waitFiles(swarm), [], 'the holder does not wait');
      waiter = lockRun(trees[0], { name: 'wait' });
      const file = path.join(swarm, 'lock-wait', `${waiter.pid}.json`);
      for await (const _ of loopWhile((i) => i < 200 && !existsSync(file))) {
        await sleep(50);
      }
      await sleep(100);
      const wait = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(wait.name, 'wait');
      assert.equal(wait.ticket, 160);
      assert.equal(wait.by, 'agent');
      assert.ok(!Number.isNaN(new Date(wait.since).getTime()), `since ${wait.since}`);
    },
    { cwd: main },
  );
  assert.equal(await waiter.done, 0);
  assert.deepEqual(waitFiles(swarm), []);
});

test('with the record unwritable the command runs and gives its own exit code', async (t) => {
  const { main } = checkout(t);
  mkdirSync(path.join(main, '.claude'));
  writeFileSync(path.join(main, '.claude', 'swarm'), 'a file, so no folder can be made here');
  assert.equal(await lockRun(main, { name: 'ro', code: 3 }).done, 3);
  assert.equal(await withLock('ro', () => 'done', { cwd: main }), 'done');
});
