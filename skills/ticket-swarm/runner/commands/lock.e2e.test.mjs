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
import { acquire, agentSeat, withLock } from './lock.mjs';
import { agentsAtOnce, commonDir, lockSlots, testSlots } from './lockrecord.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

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
      await sleep(3);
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
    writeFileSync(path.join(`${dir}.q`, '000000000000001-999999999-0'), '');
    await acquire(dir, 'y', { pollMs: 5 });
    assert.deepEqual(readdirSync(`${dir}.q`), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const SWARM = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');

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
      await until(() => waitFiles(swarm).length > 0, 'the second waits');
      await sleep(2500);
    },
    { cwd: main },
  );
  await held.promise;
  const t0 = Date.now();
  const second = withLock('two', () => {}, { cwd: main }).then(() => Date.now() - t0);
  const [, elapsed] = await Promise.all([first, second]);
  const [a, b] = records(swarm);
  assert.equal(records(swarm).length, 2);
  assert.equal(a.name, 'two');
  assert.equal(a.waitedMs, 0, 'the first did not wait');
  assert.ok(a.heldMs >= 2400, `the first held ${a.heldMs}`);
  assert.ok(b.waitedMs >= 2400, `the second waited ${b.waitedMs}`);
  assert.ok(b.waitedMs + b.heldMs <= elapsed, `waited ${b.waitedMs}, held ${b.heldMs} in ${elapsed} ms`);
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
  symlinkSync(main, link, 'junction');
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
      for await (const _ of loopWhile((i) => i < 1200 && !existsSync(file))) {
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

function slotLock(t) {
  const root = tmp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 's.lock');
  const slot = (i) => (i === 0 ? dir : `${dir}.${i}`);
  const leave = (i) => rmSync(slot(i), { recursive: true, force: true });
  const holder = (i, { pid = process.pid, at = Date.now() } = {}) => {
    mkdirSync(slot(i));
    writeFileSync(path.join(slot(i), 'owner.json'), JSON.stringify({ pid, t: at }));
  };
  const call = (slots) => {
    const state = { entered: false };
    acquire(dir, 's', { pollMs: 5, slots }).then(
      () => {
        state.entered = true;
      },
      () => {},
    );
    return state;
  };
  return { dir, slot, leave, holder, call };
}

async function until(done, what) {
  for await (const _ of loopWhile((i) => i < 2000 && !done())) {
    await sleep(10);
  }
  assert.ok(done(), what);
}

test('with 2 slots two calls are in at once and a third waits until one leaves', async (t) => {
  const { slot, leave, call } = slotLock(t);
  const a = call(2);
  await until(() => a.entered, 'the first gets in');
  const b = call(2);
  await until(() => b.entered, 'the second gets in');
  assert.ok(existsSync(slot(0)) && existsSync(slot(1)), 'slot 0 is the folder itself, slot 1 is <dir>.1');
  const c = call(2);
  await sleep(100);
  assert.equal(c.entered, false, 'the third waits');
  leave(1);
  await until(() => c.entered, 'the third gets in');
  assert.ok(existsSync(slot(1)), 'it took the free slot');
});

test('with 2 slots the waiters get slots in the order they came', async (t) => {
  const { leave, holder, call } = slotLock(t);
  holder(0);
  holder(1);
  const waiting = [];
  for await (const _ of [1, 2, 3]) {
    waiting.push(call(2));
    await sleep(3);
  }
  const entered = () => waiting.map((w) => w.entered);
  for await (const [i, left] of [0, 1, 0].entries()) {
    leave(left);
    await until(() => waiting[i].entered, `waiter ${i} gets in`);
    await sleep(50);
    assert.deepEqual(entered(), [true, i >= 1, i >= 2]);
  }
});

test('with one slot a holder keeps every other call out', async (t) => {
  const { slot, leave, call, holder } = slotLock(t);
  holder(0);
  const byDefault = call();
  await sleep(100);
  assert.equal(byDefault.entered, false);
  assert.ok(!existsSync(slot(1)), 'no second slot is taken');
  leave(0);
  await until(() => byDefault.entered, 'it gets in after the holder');
});

for (const dead of [0, 1, 2]) {
  test(`a dead holder in slot ${dead} frees that slot`, async (t) => {
    const { slot, holder, call } = slotLock(t);
    for (const i of [0, 1, 2]) {
      holder(i, i === dead ? { pid: 999_999_999 } : {});
    }
    const a = call(3);
    await until(() => a.entered, 'the call gets in');
    assert.ok(existsSync(slot(dead)));
  });
}

test('a stale holder in a later slot frees that slot', async (t) => {
  const { holder, call } = slotLock(t);
  holder(0);
  holder(1, { at: Date.now() - 31 * 60e3 });
  const a = call(2);
  await until(() => a.entered, 'the call gets in');
});

test('a lower number lets none in until enough holders have left', async (t) => {
  const { leave, holder, call } = slotLock(t);
  for (const i of [0, 1, 2]) {
    holder(i);
  }
  const a = call(2);
  await sleep(60);
  assert.equal(a.entered, false, '3 holders, 2 slots');
  leave(0);
  await sleep(100);
  assert.equal(a.entered, false, 'slot 0 is free, but 2 holders are still in');
  leave(2);
  await until(() => a.entered, 'one holder is left, so the call gets in');
});

test('with the number lowered to 1 a holder in a later slot keeps the call out', async (t) => {
  const { leave, holder, call } = slotLock(t);
  holder(1);
  const a = call(1);
  await sleep(100);
  assert.equal(a.entered, false);
  leave(1);
  await until(() => a.entered, 'it gets in after the holder');
});

function boardConfig(root, config) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const text = typeof config === 'string' ? config : JSON.stringify(config);
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), text);
}

const slotsConfig = (slots) => ({ repo: 'o/r', swarm: { lockSlots: slots } });

test('lockSlots gives the number of the name, from 1 to 16', (t) => {
  const { main } = checkout(t);
  boardConfig(main, slotsConfig({ gates: 2, most: 16, one: 1 }));
  assert.equal(lockSlots(main, 'gates'), 2);
  assert.equal(lockSlots(main, 'most'), 16);
  assert.equal(lockSlots(main, 'one'), 1);
  assert.equal(lockSlots(main, 'unlisted'), 1);
});

test('lockSlots gives 1 with no setting or an invalid one', (t) => {
  const { main } = checkout(t);
  assert.equal(lockSlots(main, 'gates'), 1, 'no board config');
  for (const config of ['not json', { repo: 'o/r' }, { swarm: {} }, slotsConfig(null), slotsConfig(3)]) {
    boardConfig(main, config);
    assert.equal(lockSlots(main, 'gates'), 1, JSON.stringify(config));
  }
  for (const value of [0, -1, 17, 1.5, '2', true, null, [2], {}]) {
    boardConfig(main, slotsConfig({ gates: value }));
    assert.equal(lockSlots(main, 'gates'), 1, JSON.stringify(value));
  }
});

test('lockSlots reads the main checkout, also from a worktree', (t) => {
  const { main, trees } = checkout(t, 't179-coder');
  boardConfig(main, slotsConfig({ gates: 3 }));
  boardConfig(trees[0], slotsConfig({ gates: 5 }));
  assert.equal(lockSlots(trees[0], 'gates'), 3);
});

function stayIn(t, name, cwd, run) {
  const gate = Promise.withResolvers();
  const state = { entered: false, leave: gate.resolve };
  state.done = withLock(
    name,
    () => {
      state.entered = true;
      return gate.promise;
    },
    { cwd, run },
  );
  t.after(async () => {
    gate.resolve();
    await state.done;
  });
  return state;
}

test('withLock admits as many holders as the setting says and records the slot of each', async (t) => {
  const { main, swarm } = checkout(t);
  boardConfig(main, slotsConfig({ pair: 2 }));
  const a = stayIn(t, 'pair', main);
  await until(() => a.entered, 'the first gets in');
  const b = stayIn(t, 'pair', main);
  await until(() => b.entered, 'the second gets in while the first holds');
  const c = stayIn(t, 'pair', main);
  const waitFile = path.join(swarm, 'lock-wait', `${process.pid}.json`);
  await until(() => existsSync(waitFile), 'the third waits');
  assert.equal(c.entered, false);
  b.leave();
  await b.done;
  await until(() => c.entered, 'the third gets in after one leaves');
  c.leave();
  await c.done;
  a.leave();
  await a.done;
  const [second, third, first] = records(swarm);
  assert.deepEqual([first.slot, second.slot].toSorted(), [0, 1]);
  assert.equal(third.slot, second.slot, 'the third took the slot that was freed');
  assert.equal(second.waitedMs, 0);
  assert.ok(third.waitedMs > 0, `the third waited ${third.waitedMs}`);
  assert.ok(first.heldMs >= third.waitedMs, `the first held ${first.heldMs}`);
});

test('with no setting the record has slot 0', async (t) => {
  const { main, swarm } = checkout(t);
  await withLock('plain', () => {}, { cwd: main });
  assert.equal(records(swarm)[0].slot, 0);
});

test('a change of the setting applies to the next call, and to the lock command', async (t) => {
  const { main, trees, swarm } = checkout(t, 't179-coder');
  let waiter;
  t.after(() => waiter?.kill());
  const a = stayIn(t, 'change', main);
  await until(() => a.entered, 'the first gets in');
  boardConfig(main, slotsConfig({ change: 2 }));
  let code = null;
  waiter = lockRun(trees[0], { name: 'change' });
  waiter.done.then((c) => {
    code = c;
  });
  await until(() => code !== null, 'the command runs while the first holds');
  assert.equal(code, 0);
  a.leave();
  await a.done;
  const [command, first] = records(swarm);
  assert.deepEqual([first.slot, command.slot].toSorted(), [0, 1]);
});

const writeTestSlots = (main, value) => {
  mkdirSync(path.join(main, '.claude', 'swarm'), { recursive: true });
  writeFileSync(
    path.join(main, '.claude', 'swarm', 'test-slots.json'),
    typeof value === 'string' ? value : JSON.stringify(value),
  );
};

test('lockSlots uses test-slots.json for gates before board.json, and only for gates', (t) => {
  const { main } = checkout(t);
  boardConfig(main, slotsConfig({ gates: 2, other: 4 }));
  writeTestSlots(main, { gates: 5, files: 3 });
  assert.equal(lockSlots(main, 'gates'), 5);
  assert.equal(lockSlots(main, 'other'), 4);
  assert.equal(lockSlots(main, 'files'), 1);
});

test('lockSlots falls back to board.json, then 1, when test-slots.json is missing or invalid', (t) => {
  const { main } = checkout(t);
  assert.equal(lockSlots(main, 'gates'), 1);
  boardConfig(main, slotsConfig({ gates: 2 }));
  for (const bad of ['not json', { gates: 0 }, { gates: 17 }, { gates: 1.5 }, { gates: '3' }, { gates: null }, {}]) {
    writeTestSlots(main, bad);
    assert.equal(lockSlots(main, 'gates'), 2, JSON.stringify(bad));
  }
  boardConfig(main, { repo: 'o/r' });
  writeTestSlots(main, { gates: 17 });
  assert.equal(lockSlots(main, 'gates'), 1);
  writeTestSlots(main, { gates: 16 });
  assert.equal(lockSlots(main, 'gates'), 16);
});

test('testSlots reads the file of the main checkout', (t) => {
  const { main } = checkout(t);
  assert.deepEqual(testSlots(main), {});
  writeTestSlots(main, { gates: 3, files: 2 });
  assert.equal(testSlots(main).gates, 3);
  assert.equal(testSlots(main).files, 2);
});

test('a raise from 1 to 2 admits the waiter within a few polls; a lower count never stops a holder', async (t) => {
  const { main } = checkout(t);
  const { holder, call, slot } = slotLock(t);
  holder(0);
  let slots = 1;
  const waiter = call(() => slots);
  await sleep(100);
  assert.equal(waiter.entered, false, 'one slot, one holder');
  slots = 2;
  writeTestSlots(main, { gates: 2 });
  await until(() => waiter.entered, 'the waiter gets in after the raise');
  assert.ok(existsSync(slot(0)), 'the holder stays in');
  slots = 1;
  await sleep(50);
  assert.ok(existsSync(slot(0)) && existsSync(slot(1)), 'a lower count removes no holder');
});

test('a run at its own limit waits, and lets a later run pass it', async (t) => {
  const { main } = checkout(t);
  writeTestSlots(main, { gates: 3, runs: { p1: 1 } });
  const enter = (run) => stayIn(t, 'gates', main, run);
  const first = enter('p1');
  await until(() => first.entered, 'the first of p1 gets in');
  const second = enter('p1-catchup');
  await sleep(50);
  const other = enter('p2');
  await until(() => other.entered, 'p2 passes the second of p1');
  assert.equal(second.entered, false);
  first.leave();
  await first.done;
  await until(() => second.entered, 'the second of p1 gets in after the first left');
});

test('the seats hold the agents of all the runs together, and a higher number lets one in', async (t) => {
  const { main, trees } = checkout(t, 't9-coder');
  assert.equal(agentsAtOnce(main), 16);
  writeTestSlots(main, { agents: 1 });
  const told = [];
  const seat = (cwd, run) => agentSeat(cwd, { run, keepMs: 60e3, pollMs: 5, onWait: (most) => told.push(most) });
  const leave = await seat(main, 'p1');
  let next = null;
  const waits = seat(trees[0], 'p2').then((own) => {
    next = own;
  });
  await sleep(100);
  assert.equal(next, null);
  assert.equal(told[0], 1);
  writeTestSlots(main, { agents: 2 });
  await waits;
  next();
  leave();
  leave();
  writeTestSlots(main, { agents: 1 });
  (await seat(main, 'p1'))();
});

test('two agents that start at the same moment both get a seat with no wait', async (t) => {
  const root = tmp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
  const waits = [];
  const seat = () => agentSeat(root, { run: 'p1', keepMs: 60e3, pollMs: 20, onWait: () => waits.push('waits') });
  const leaves = await Promise.all(Array.from({ length: 12 }, seat));
  for (const leave of leaves) {
    leave();
  }

  assert.deepEqual(waits, []);
});
