import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import { SwarmGates, gateTail } from './gates.mjs';
import { TIMED_OUT } from './lock.mjs';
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
