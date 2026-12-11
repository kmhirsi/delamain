// `catchUpOf`: the catch-up of a parent for the Web UI, from its state, log and gate progress files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { catchUpOf } from './webui-catchup.mjs';

const N = 312;
const KEY = `p${N}-catchup`;
const MERGE = { t: '11:00', n: N, text: `catch-up: merge main into parent/${N}` };

/** A swarm dir with the catch-up state `state` and, when given, its gate progress `progress`. */
function makeRoot(t, { state, progress } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-catchup-unit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'gates'), { recursive: true });
  writeFileSync(path.join(dir, `${KEY}.json`), JSON.stringify({ base: `parent/${N}`, tickets: {}, ...state }));
  writeFileSync(path.join(dir, `${KEY}.log`), `11:00 #${N} ${MERGE.text}\n`);
  if (progress) {
    writeFileSync(path.join(dir, 'gates', `${KEY}-catchup.json`), JSON.stringify(progress));
  }
  return root;
}

function catchUp(root, { lines = [MERGE], live = true } = {}) {
  const run = { key: KEY, base: `parent/${N}`, live, lines };
  return catchUpOf({ root, n: N, run, waits: new Map(), pidAlive: () => true });
}

const AT = '2026-12-09T10:00:00.000Z';
const step = (name, ms) => ({ step: name, at: AT, ...(ms !== undefined && { ms }) });

for (const [name, phase] of [
  ['merging', /^merging$/u],
  ['deps', /^deps$/u],
  ['merger', /^(?:conflicts|merger)$/u],
  ['gates', /^gates$/u],
  ['resync', /^resync$/u],
  ['land', /^land$/u],
]) {
  void test(`a running catch-up at step ${name} has its phase`, (t) => {
    const root = makeRoot(t, {
      state: { phase: 'running', step: name, stepAt: AT, steps: [step('merging', 2000), step(name)] },
    });
    assert.match(catchUp(root).phase, phase);
  });
}

void test('a catch-up that ended has the phase done or failed', (t) => {
  assert.equal(catchUp(makeRoot(t, { state: { phase: 'done', step: null } })).phase, 'done');
  const failed = makeRoot(t, { state: { phase: 'failed', step: null, reason: 'catch-up gate failed: x' } });
  assert.equal(catchUp(failed).phase, 'failed');
});

void test('a catch-up whose runner is gone with no end has died', (t) => {
  const root = makeRoot(t, { state: { phase: 'running', step: 'gates', steps: [step('gates')] } });
  assert.equal(catchUp(root, { live: false }).phase, 'died');
});

void test('a catch-up carries its steps with their times and its pass', (t) => {
  const steps = [step('merging', 2000), step('gates', 161_000), step('resync', 110_000), step('gates')];
  const root = makeRoot(t, { state: { phase: 'running', step: 'gates', stepAt: AT, pass: 2, steps } });
  const model = catchUp(root);
  assert.deepEqual(
    model.steps.map((s) => s.step),
    ['merging', 'gates', 'resync', 'gates'],
  );
  assert.deepEqual(
    model.steps.map((s) => s.ms),
    [2000, 161_000, 110_000, undefined],
  );
  assert.equal(model.pass, 2);
});

void test('a catch-up in its gates carries the gate of its catchup progress file', (t) => {
  const now = Date.now();
  const progress = {
    cmds: [
      { cmd: 'npm run check', state: 'pass', ms: 4000 },
      { cmd: 'node bin/test-unit.mjs', state: 'run', ms: 0 },
    ],
    i: 1,
    mode: 'count',
    done: 3,
    total: 10,
    doneMs: 0,
    totalMs: 0,
    recent: [],
    startedAt: now - 9000,
    cmdStartedAt: now - 5000,
    expectMs: 0,
    at: now,
  };
  const root = makeRoot(t, { state: { phase: 'running', step: 'gates', steps: [step('gates')] }, progress });
  const { gate } = catchUp(root);
  assert.ok(gate, 'no gate');
  assert.equal(gate.cmd, 'node bin/test-unit.mjs');
  assert.equal(gate.i, 2);
  assert.equal(gate.of, 2);
  assert.equal(gate.pct, 30);
});

void test('a catch-up out of its gates carries no gate', (t) => {
  const progress = { cmds: [{ cmd: 'npm run check', state: 'wait', ms: 0 }], i: 0, mode: 'unknown', at: Date.now() };
  const root = makeRoot(t, { state: { phase: 'running', step: 'merging', steps: [step('merging')] }, progress });
  assert.equal(catchUp(root).gate, undefined);
});
