import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { recordRun } from '../../runner/machines/store.mjs';
import { testsChecks } from './tests.mjs';

const NOW = Date.parse('2026-01-20T10:00:00Z');
const FULL = 'npm test';
const QUICK = 'npm run test:unit -- {e2e}';
const ONE = 'node --test';

const GOOD = {
  checks: ['npm run lint', FULL],
  ticketChecks: ['npm run lint', QUICK],
  affected: { [QUICK]: 'node --test {files}' },
  retest: ONE,
};

const write = (file, data) => writeFileSync(file, JSON.stringify(data));

function repo(t, swarm, { locks = [], tries, flaky } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-tests-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  write(path.join(root, 'docs', 'agents', 'board.json'), { repo: 'acme/widget', swarm });
  writeFileSync(path.join(dir, 'locks.jsonl'), locks.map((l) => `${JSON.stringify(l)}\n`).join(''));
  if (tries) {
    write(path.join(dir, 'test-tries.json'), tries);
  }
  if (flaky) {
    write(path.join(dir, 'flaky.json'), { files: flaky });
  }
  return root;
}

const run = (root, id) => testsChecks.find((c) => c.id === id).run(root, { now: () => NOW });

const tried = (lines, more) => ({ one: { cmd: ONE, file: 'lib/a.test.mjs', ok: true, lines, ...more } });

const lock = (cmd, seconds, more = {}) => ({ name: 'gates', cmd, heldMs: seconds * 1000, ...more });

void test('no row of the Tests section blocks Start, and none counts without a test command', (t) => {
  const root = repo(t, { checks: ['npm run lint'] });
  for (const check of testsChecks) {
    assert.equal(check.group, 'tests');
    assert.equal(check.blocking, false);
    assert.equal(run(root, check.id).status, 'skip');
  }
});

void test('the three levels have the middle time of their own runs, without the failed ones', (t) => {
  const locks = [
    lock(FULL, 600),
    lock(FULL, 5, { code: 1 }),
    lock(FULL, 660, { code: 0 }),
    lock('npm run test:unit --', 90),
    lock('node --test "a.test.mjs" "b.test.mjs"', 100),
    lock('node --test "a.test.mjs"', 7),
  ];
  const out = run(repo(t, GOOD, { locks }), 'tests-split');
  assert.equal(out.status, 'pass');
  assert.deepEqual(
    out.levels.map((l) => [l.id, l.time, l.runs, l.cmd, Boolean(l.bad)]),
    [
      ['coding', '7 s', 1, ONE, false],
      ['ticket', '1 min 35 s', 2, 'npm run test:unit', false],
      ['feature', '10 min 30 s', 2, FULL, false],
    ],
  );
});

void test('one test command for all is red, unless all tests are quick', (t) => {
  const same = { checks: [FULL] };
  const slow = run(repo(t, same, { locks: [lock(FULL, 840)] }), 'tests-split');
  assert.equal(slow.status, 'fail');
  assert.match(slow.detail, /all 14 min of tests/u);
  assert.match(slow.fix.prompt, /swarm\.ticketChecks/u);
  assert.deepEqual(
    slow.levels.map((l) => Boolean(l.bad)),
    [true, true, false],
  );
  const quick = run(repo(t, same, { locks: [lock(FULL, 12)] }), 'tests-split');
  assert.equal(quick.status, 'pass');
  assert.ok(quick.levels.every((l) => !l.bad));
});

void test('one file alone needs swarm.retest', (t) => {
  assert.equal(run(repo(t, GOOD), 'tests-one-file').status, 'pass');
  assert.match(run(repo(t, { checks: [FULL] }), 'tests-one-file').fix.prompt, /swarm\.retest/u);
});

void test('the output is not judged before it is tried, and a new command is tried again', (t) => {
  const untried = run(repo(t, GOOD), 'tests-output');
  assert.equal(untried.optional, true);
  assert.match(untried.fix.command, /swarm try-tests one$/u);
  assert.equal(run(repo(t, GOOD, { tries: tried(20) }), 'tests-output').status, 'pass');
  const long = run(repo(t, GOOD, { tries: tried(57) }), 'tests-output');
  assert.equal(long.status, 'warn');
  assert.match(long.detail, /prints 57 lines/u);
  assert.ok(long.fix.prompt);
  assert.equal(run(repo(t, GOOD, { tries: tried(5, { cmd: 'old' }) }), 'tests-output').optional, true);
});

void test('a flaky test opens its issue, or asks an agent while it has none', (t) => {
  const file = 'lib/a.test.mjs';
  const of = (f) =>
    run(repo(t, GOOD, { flaky: { [file]: { hits: 2, seen: 0, last: '2026-01-19', ...f } } }), 'tests-flaky');
  assert.match(of({}).fix.prompt, /lib\/a\.test\.mjs/u);
  assert.equal(of({}).detail, 'a.test.mjs failed 2 times and then passed');
  const filed = of({ issue: 7, seen: 2 });
  assert.deepEqual(filed.link, { text: 'Open #7', href: 'https://github.com/acme/widget/issues/7' });
  assert.equal(filed.fix, undefined);
  assert.equal(of({ seen: 2 }).status, 'pass', 'the owner dismissed it');
  assert.equal(of({ last: '2025-12-01' }).status, 'pass', 'it is long ago');
});

void test('two runs at once: not tried, running, passed, and what a failure means', (t) => {
  const of = (two) => run(repo(t, GOOD, { tries: two && { two } }), 'tests-parallel');
  assert.match(of(null).fix.command, /swarm try-tests two$/u);
  assert.equal(of({ pid: process.pid }).detail, 'trying it now');
  assert.equal(of({ pid: 2 ** 30 }).optional, true, 'a try whose process is gone counts as not tried');
  assert.equal(of({ ok: true, ms: 65e3, cmd: FULL }).detail, 'two at once passed in 1 min 5 s');
  assert.ok(of({ ok: false, alone: true, cmd: FULL }).fix.prompt);
  assert.match(of({ ok: false, alone: false, cmd: FULL }).detail, /one run alone fails too/u);
});

void test('the weakened-test check is on unless the repo turns it off', (t) => {
  assert.equal(run(repo(t, GOOD), 'tests-weakened').status, 'pass');
  assert.equal(run(repo(t, { ...GOOD, keepTests: false }), 'tests-weakened').status, 'warn');
});

void test('tests that became too large for a machine ask an agent for a plan to trim them', (t) => {
  const f = machinesFixture(t, GOOD);
  const fit = () => testsChecks.find((c) => c.id === 'tests-machines').run(f.root, { home: f.home });
  assert.equal(fit().status, 'skip');
  f.join('atlas', { gateMs: 300e3 });
  assert.deepEqual([fit().status, fit().detail], ['pass', 'all tests take 5 min on atlas']);
  recordRun({ at: 1, machine: 'atlas', repo: f.repo, kind: 'gate', cmd: 'npm test', ms: 600e3, result: 'ok' }, f.home);
  const grown = fit();
  assert.equal(grown.status, 'warn');
  assert.equal(grown.detail, 'all tests take 10 min on atlas, and took 5 min when it joined');
  assert.match(grown.fix.prompt, /list the slowest test files .* change nothing before I agree/u);
});
