import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmGates, gateTail } from './gates.mjs';
import { TIMED_OUT, withLock } from './lock.mjs';
import { SwarmTicket } from './ticket.mjs';

void test('gateTail names a failed test that is far above the end of the output', () => {
  const pass = Array.from({ length: 400 }, (_, i) => `✔ test number ${i} (0.1ms)`);
  const out = ['✔ first', '✖ the roster has each role (3ms)', '  AssertionError: 0 !== 2', ...pass, 'ℹ fail 1'].join(
    '\n',
  );
  const tail = gateTail(out);
  assert.match(tail, /✖ the roster has each role/u);
  assert.match(tail, /AssertionError: 0 !== 2/u);
  assert.match(tail, /ℹ fail 1$/u);
});

void test('gateTail with no failed test line keeps the end and drops progress dots', () => {
  const out = `${'a'.repeat(3000)}\n${'.'.repeat(40)}\nerror TS2304: Cannot find name 'foo'.`;
  const tail = gateTail(out);
  assert.equal(tail.length, 2500);
  assert.match(tail, /Cannot find name 'foo'\.$/u);
  assert.doesNotMatch(tail, /\.{40}/u);
});

void test('a locked check that hangs is killed at its time limit and exits 124', () => {
  const swarm = path.join(import.meta.dirname, '..', 'swarm.mjs');
  const hang = `node -e "setInterval(() => {}, 1000)"`;
  const t0 = Date.now();
  const r = spawnSync('node', [swarm, 'lock', '--name', `test-hang-${process.pid}`, '--timeout', '0.02', '--', hang], {
    encoding: 'utf8',
    timeout: 30e3,
  });
  assert.equal(r.status, TIMED_OUT);
  assert.match(r.stderr, /ran over 0\.02 min and was killed/u);
  assert.ok(Date.now() - t0 < 20e3);
});

void test('a gate that fails again after a tester-only round goes to every worker', () => {
  const T = {};
  const self = {
    roles: () => ['coder', 'tester', 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
  };
  const failed = { cmd: 'node --test', tail: '✖ x\n  at ticket-swarm/runner/gates.test.mjs:1:1' };
  const roles = (f) => SwarmGates.prototype.gateRoles.call(self, 1, f);
  assert.deepEqual(roles(failed), ['tester']);
  T.lastGate = { cmd: failed.cmd, roles: ['tester'] };
  assert.deepEqual(roles(failed), ['coder', 'tester']);
  assert.deepEqual(roles({ ...failed, cmd: 'npm run check' }), ['tester']);
});

const CODER_FILE = 'ticket-swarm/runner/gates.mjs';
const TESTER_FILE = 'ticket-swarm/runner/gates.test.mjs';

/** `gateRoles` of a pipeline with `workers`, for a gate output that names `files`. */
function gateRolesOf(files, { workers = ['coder', 'tester'], lastGate } = {}) {
  const T = { lastGate };
  const self = {
    roles: () => [...workers, 'merge'],
    t: () => T,
    wt: () => path.resolve(import.meta.dirname, '../..'),
    intRole: () => 'merge',
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
  };
  const tail = ['✖ x', ...files.map((f) => `  at ${f}:1:1`)].join('\n');
  return SwarmGates.prototype.gateRoles.call(self, 1, { cmd: 'node --test', tail });
}

void test('a first gate failure with files of both workers goes to the coder only', () => {
  assert.deepEqual(gateRolesOf([CODER_FILE, TESTER_FILE]), ['coder']);
});

void test('a first gate failure with no file goes to the coder only', () => {
  assert.deepEqual(gateRolesOf([]), ['coder']);
});

void test('a gate failure that names only the files of one worker goes to that worker', () => {
  assert.deepEqual(gateRolesOf([TESTER_FILE]), ['tester']);
  assert.deepEqual(gateRolesOf([CODER_FILE]), ['coder']);
});

void test('the same gate failing again after one worker reran goes to every worker', () => {
  for (const role of ['coder', 'tester']) {
    const lastGate = { cmd: 'node --test', roles: [role] };
    for (const files of [[], [CODER_FILE, TESTER_FILE], [CODER_FILE]]) {
      assert.deepEqual(gateRolesOf(files, { lastGate }), ['coder', 'tester'], `after ${role}: ${files}`);
    }
  }
});

void test('another gate failing after a coder-only round goes to the coder first', () => {
  const lastGate = { cmd: 'npm run check', roles: ['coder'] };
  assert.deepEqual(gateRolesOf([], { lastGate }), ['coder']);
});

void test('with no coder worker, an unclear gate failure goes to every worker', () => {
  const workers = ['tester', 'docs'];
  assert.deepEqual(gateRolesOf([], { workers }), workers);
  assert.deepEqual(gateRolesOf([CODER_FILE, TESTER_FILE], { workers }), workers);
});

/** `handoffTo` of a coder + tester ticket whose blocker names `files`. */
function handoffOf(files, { role = 'coder', handoffs } = {}) {
  const self = {
    t: () => ({ handoffs }),
    workersOf: () => [{ role: 'coder' }, { role: 'tester' }],
    wt: () => path.resolve(import.meta.dirname, '../..'),
    ownerOf: (_n, f) => (f.endsWith('.test.mjs') ? 'tester' : 'coder'),
  };
  return SwarmTicket.prototype.handoffTo.call(self, 1, role, `Fix needed in ${files.join(' and ')} line 3.`);
}

void test('a coder blocker that names a test file goes to the tester', () => {
  assert.deepEqual(handoffOf([TESTER_FILE]), ['tester']);
  assert.deepEqual(handoffOf([CODER_FILE, TESTER_FILE]), ['tester']);
});

void test('a blocker that names only its own files or none stops the ticket', () => {
  assert.deepEqual(handoffOf([CODER_FILE]), []);
  assert.deepEqual(handoffOf(['no/such/file.mjs']), []);
});

void test('past the handoff limit a blocker stops the ticket', () => {
  assert.deepEqual(handoffOf([TESTER_FILE], { handoffs: 2 }), []);
});

/**
 * Run the gate `cmd` of ticket 1 in a new repo under its lock `name`, while the test holds that lock for `holdMs`.
 * Returns the event lines and the lock records.
 */
async function gateUnderLock(t, { cmd, name, holdMs = 0 }) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gate-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const lines = [];
  const browser = name === 'browser';
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    dir: path.join(root, '.claude', 'swarm'),
    sw: { locked: browser ? [cmd] : [], rerun: browser ? [] : [cmd], checkTimeoutMin: 1, agentTimeoutMin: 2 },
    state: { tickets: { 1: {} } },
    history: { recordGate() {} },
    save() {},
    emit: (line) => lines.push(line),
  });
  const run = () => self.runCheck(1, root, { cmd });
  let gate;
  if (holdMs) {
    await withLock(
      name,
      async () => {
        gate = run();
        await sleep(holdMs);
      },
      { cwd: root },
    );
  } else {
    gate = run();
  }
  await gate;
  const records = () =>
    readFileSync(path.join(root, '.claude', 'swarm', 'locks.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { lines, records };
}

void test('a gate that waited for its lock logs the test and the wait time apart', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const { lines, records } = await gateUnderLock(t, { cmd, name: 'gates', holdMs: 5000 });
  const line = lines.at(-1);
  const split = /^#1 check ok \(tests (?<tests>\d+)s, waited (?<waited>\d+)s\): node -e "process\.exit\(0\)"$/u;
  assert.match(line, split);
  const { tests, waited } = split.exec(line).groups;
  assert.ok(Number(waited) >= 1, line);
  assert.ok(Number(tests) < 5, line);
  const gate = records().find((r) => r.ticket === 1);
  assert.equal(gate?.by, 'runner', 'the runner records its ticket and itself');
});

void test('a failed gate that waited splits the time the same way', async (t) => {
  const cmd = 'node -e "process.exit(1)"';
  const { lines } = await gateUnderLock(t, { cmd, name: 'browser', holdMs: 5000 });
  assert.match(lines.at(-1), /^#1 check failed \(tests \d+s, waited [1-9]\d*s\): node -e "process\.exit\(1\)"$/u);
});

void test('a gate that did not wait logs one time', async (t) => {
  const cmd = 'node -e "process.exit(0)"';
  const { lines } = await gateUnderLock(t, { cmd, name: 'gates' });
  assert.match(lines.at(-1), /^#1 check ok \(\d+s\): node -e "process\.exit\(0\)"$/u);
});
