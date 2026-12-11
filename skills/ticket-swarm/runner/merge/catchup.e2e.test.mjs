// `catchup` runs the repo gates again only when the parent branch moved while it ran.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BRANCH,
  OPTIONS,
  PARENT,
  claudeJson,
  commitFile,
  configOf,
  git,
  makeRepo as makeCatchUpRepo,
} from '../../fixtures/catchup-harness.mjs';
import { STARTS } from '../commands/start.mjs';

/**
 * The gate: records its name and the files it saw. When `.claude/land` names a commit, the first run moves
 * the parent branch to it, as a ticket that lands during the catch-up does.
 */
const GATE = `
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
const at = (name) => path.join(import.meta.dirname, name);
const run = { gate: process.argv[2], main: existsSync('main.txt'), landed: existsSync('landed.txt') };
appendFileSync(at('gate.log'), JSON.stringify(run) + '\\n');
if (process.argv[2] === 'red') {
  process.exit(1);
}
if (existsSync(at('land'))) {
  const sha = readFileSync(at('land'), 'utf8');
  rmSync(at('land'));
  execFileSync('git', ['update-ref', 'refs/heads/${BRANCH}', sha]);
}
`;

const makeRepo = (t) => makeCatchUpRepo(t, 'swarm-catchup-', GATE);

async function runCatchUp(root, { affected = false, ticketChecks = false, red = false, args = [], swarm = {} } = {}) {
  const gate = path.join(root, '.claude', 'gate.mjs');
  const cfg = configOf(root, {
    checks: [`node "${gate}" first`, `node "${gate}" ${red ? 'red' : 'second'}`],
    ...(ticketChecks && { ticketChecks: [`node "${gate}" unit`] }),
    ...(affected && { affected: { [`node "${gate}" first`]: `node "${gate}" affected {files}` } }),
    ...swarm,
  });
  await STARTS.catchup({ cfg, current: 'main' }, [String(PARENT), ...args]);
}

function gateRuns(root) {
  const log = path.join(root, '.claude', 'gate.log');
  assert.ok(existsSync(log), 'no gate ran');
  return readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

const onBranch = (root, ref) => git(root, 'merge-base', ref, BRANCH) === git(root, 'rev-parse', ref);

/** Make a ticket land on the parent branch while the first gate of the catch-up runs; returns its commit. */
function landDuringGates(root) {
  git(root, 'checkout', '-q', '-b', 'ticket', BRANCH);
  const landed = commitFile(root, 'landed.txt');
  git(root, 'checkout', '-q', 'main');
  writeFileSync(path.join(root, '.claude', 'land'), landed);
  return landed;
}

/** A catch-up that lands: its name, the options of `runCatchUp`, and the gates it runs. */
const LANDS = [
  ['a catch-up whose parent branch does not move runs each gate once', {}, ['first', 'second']],
  ['with swarm.affected, a catch-up still runs the full gate commands', { affected: true }, ['first', 'second']],
  ['with swarm.ticketChecks, a catch-up runs them and not the full swarm.checks', { ticketChecks: true }, ['unit']],
  ['with no swarm.ticketChecks, a catch-up falls back to swarm.checks', {}, ['first', 'second']],
];

for (const [name, options, gates] of LANDS) {
  void test(name, OPTIONS, async (t) => {
    const root = makeRepo(t);
    await runCatchUp(root, options);
    assert.deepEqual(
      gateRuns(root).map((r) => r.gate),
      gates,
    );
    assert.ok(onBranch(root, 'main'), 'main is merged into the parent branch');
  });
}

void test('a commit that lands during a catch-up is merged, gated again and kept', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const landed = landDuringGates(root);
  await runCatchUp(root);
  const runs = gateRuns(root);
  assert.deepEqual(
    runs.map((r) => r.gate),
    ['first', 'second', 'first', 'second'],
  );
  assert.deepEqual(
    runs.map((r) => r.landed),
    [false, false, true, true],
  );
  assert.ok(
    runs.every((r) => r.main),
    'every gate run holds the merged ref',
  );
  assert.ok(onBranch(root, landed), 'the landed commit is on the parent branch');
  assert.ok(onBranch(root, 'main'), 'main is merged into the parent branch');
});

void test('a catch-up whose gate fails does not land the merge', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await assert.rejects(async () => runCatchUp(root, { red: true }), /catch-up gate failed/u);
  assert.ok(!onBranch(root, 'main'), 'main is not merged into the parent branch');
});

void test('a catch-up from a branch that is gone names the missing ref and runs no gate', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await assert.rejects(async () => runCatchUp(root, { args: ['--from', 'parent/gone'] }), /parent\/gone is no commit/u);
  assert.ok(!existsSync(path.join(root, '.claude', 'gate.log')), 'no gate ran');
});

void test(
  'with --land-failed, a catch-up whose gate fails lands the merge and logs the failure',
  OPTIONS,
  async (t) => {
    const root = makeRepo(t);
    await runCatchUp(root, { red: true, args: ['--land-failed'] });
    assert.ok(onBranch(root, 'main'), 'main is merged into the parent branch');
    const log = readFileSync(path.join(root, '.claude', 'swarm', `p${PARENT}-catchup.log`), 'utf8');
    assert.match(log, /catch-up gate failed, landing anyway \(--land-failed\)/u);
  },
);

void test('a second catch-up of a tree that already passed runs no gate again', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root);
  const before = gateRuns(root).length;
  await runCatchUp(root);
  assert.equal(gateRuns(root).length, before, 'the same tree passed the same gates: they come from the cache');
});

/** The state file of the catch-up of the parent. */
const catchUpState = (root) => claudeJson(root, 'swarm', `p${PARENT}-catchup.json`);

/** The named steps the catch-up recorded, in order. */
function stepsOf(root) {
  const { steps } = catchUpState(root);
  assert.ok(Array.isArray(steps), 'the state keeps no steps');
  return steps.filter((s) => s.step);
}

/** Whether `want` comes in `names` in that order, with other names between allowed. */
function inOrder(names, want) {
  let at = 0;
  for (const name of names) {
    if (name === want[at]) {
      at += 1;
    }
  }
  return at === want.length;
}

void test('a clean catch-up records its merge, gates and land in order, each with its time', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root);
  const steps = stepsOf(root);
  const names = steps.map((s) => s.step);
  assert.ok(inOrder(names, ['merging', 'gates', 'land']), `steps: ${names.join(', ')}`);
  assert.ok(!names.includes('merger'), 'a clean merge needs no merger');
  assert.ok(!names.includes('resync'), 'a base that stays needs no re-sync');
  let last = 0;
  for (const s of steps) {
    const at = Date.parse(s.at);
    assert.ok(Number.isFinite(at), `step ${s.step} has no time it began`);
    assert.ok(at >= last, `step ${s.step} began before the step before it`);
    last = at;
    assert.equal(typeof s.ms, 'number', `step ${s.step} has no time it took`);
    assert.ok(s.ms >= 0, `step ${s.step} took ${s.ms} ms`);
  }
});

void test('a base that moves during the gates records a re-sync at pass 2', OPTIONS, async (t) => {
  const root = makeRepo(t);
  landDuringGates(root);
  await runCatchUp(root);
  const steps = stepsOf(root);
  const names = steps.map((s) => s.step);
  assert.ok(inOrder(names, ['merging', 'gates', 'resync', 'gates', 'land']), `steps: ${names.join(', ')}`);
  const resync = steps.find((s) => s.step === 'resync');
  assert.equal(resync.pass ?? catchUpState(root).pass, 2);
});

void test('a catch-up with an install records the deps step before its gates', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root, { swarm: { install: 'node -e ""' } });
  const names = stepsOf(root).map((s) => s.step);
  assert.ok(inOrder(names, ['deps', 'gates', 'land']), `steps: ${names.join(', ')}`);
});

void test('a catch-up with no install records no deps step', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root);
  assert.ok(!stepsOf(root).some((s) => s.step === 'deps'));
});
