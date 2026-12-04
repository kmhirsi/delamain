// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from './schedule.mjs';

const SHA_1 = '1'.repeat(40);
const SHA_2 = '2'.repeat(40);
const GATES = ['npm run check', 'npm test'];

const FIXTURES = {
  'node --test (TAP)': (n) => `TAP version 13\nok 1 - a\n1..${n}\n# tests ${n}\n# suites 0\n# pass ${n}\n# fail 0\n`,
  'node --test (spec)': (n) => `✔ a (1ms)\nℹ tests ${n}\nℹ suites 0\nℹ pass ${n}\nℹ fail 0\n`,
  vitest: (n) => ` ✓ src/a.test.ts (4 tests) 3ms\n\n Test Files  3 passed (3)\n      Tests  ${n} passed (${n})\n`,
  jest: (n) => `PASS ./a.test.js\n\nTest Suites: 3 passed, 3 total\nTests:       ${n} passed, ${n} total\n`,
};
const tap = FIXTURES['node --test (TAP)'];

/** A temporary repo whose board config names a lint gate and a test gate. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-tests-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', swarm: { checks: GATES } };
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'widget' }));
  return root;
}

/** A fake world: `head` is the HEAD of main, `output` is what the test gate prints. */
function fakeWorld(output) {
  const world = { head: SHA_1, output };
  world.exec = (command, args) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    if (line.startsWith('npm test')) {
      return Promise.resolve(world.output);
    }
    if (line.startsWith('npm run check')) {
      return Promise.resolve('ok\n');
    }
    return /^git\b.*\brev-parse\b.*refs\/heads\//u.test(line) ? `${world.head}\n` : '';
  };
  return world;
}

const schedule = (root, world) => scheduleChecks({ root, exec: world.exec, lock: async (_name, run) => run() });

/** Run what is due, let the gates finish and give the `tests-ran` check. */
async function testsRan(checks) {
  checks.tick();
  await sleep(150);
  const found = checks.result().checks.find((c) => c.id === 'tests-ran');
  assert.ok(found, 'no tests-ran check');
  assert.equal(found.group, 'standards');
  return found;
}

const stored = (root) => JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'health-tests.json'), 'utf8'));

function passes(check, count, sha) {
  assert.equal(check.status, 'pass', check.detail);
  assert.match(check.detail, new RegExp(`\\b${count} tests at ${sha.slice(0, 7)}`, 'u'));
}

for (const [runner, fixture] of Object.entries(FIXTURES)) {
  void test(`the count of a ${runner} summary is read and stored`, async (t) => {
    const root = repo(t);
    const check = await testsRan(schedule(root, fakeWorld(fixture(137))));
    passes(check, 137, SHA_1);
    assert.deepEqual(stored(root), { sha: SHA_1, tests: 137 });
  });

  void test(`0 tests in a ${runner} summary fails`, async (t) => {
    const check = await testsRan(schedule(repo(t), fakeWorld(fixture(0))));
    assert.equal(check.status, 'fail', check.detail);
  });
}

void test('a test gate output with no count fails', async (t) => {
  const check = await testsRan(schedule(repo(t), fakeWorld('ok\n')));
  assert.equal(check.status, 'fail', check.detail);
});

/** The check of a second HEAD of main, after a first HEAD with `before` tests. */
async function secondHead(t, before, after, { restart = false } = {}) {
  const root = repo(t);
  const world = fakeWorld(tap(before));
  let checks = schedule(root, world);
  passes(await testsRan(checks), before, SHA_1);
  Object.assign(world, { head: SHA_2, output: tap(after) });
  if (restart) {
    checks = schedule(root, world);
  }
  return { root, check: await testsRan(checks) };
}

for (const restart of [false, true]) {
  const when = restart ? ' after a restart' : '';

  void test(`a drop from 120 to 110 tests fails with both numbers${when}`, async (t) => {
    const { check } = await secondHead(t, 120, 110, { restart });
    assert.equal(check.status, 'fail', check.detail);
    assert.match(check.detail, /\b120\b/u);
    assert.match(check.detail, /\b110\b/u);
  });

  for (const after of [120, 130]) {
    void test(`a change from 120 to ${after} tests passes${when}`, async (t) => {
      const { root, check } = await secondHead(t, 120, after, { restart });
      passes(check, after, SHA_2);
      assert.deepEqual(stored(root), { sha: SHA_2, tests: after });
    });
  }
}
