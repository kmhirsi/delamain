// The shared marks of Web UI v2: the orb pattern of a role, the tier badge and the round pips (SPEC 2, 4.1, 4.3, 4.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ORB_PATTERNS, PATTERNS, roundPips, tierLabel } from './marks.mjs';

void test('each role has its orb pattern', () => {
  const roles = {
    coder: 'working',
    tester: 'composing',
    reviewer: 'searching',
    merger: 'weaving',
    optimizer: 'solving',
    orchestrator: 'connecting',
  };
  for (const [role, pattern] of Object.entries(roles)) {
    assert.equal(PATTERNS[role], pattern, role);
  }
});

void test('the tier badge names the tier, and an old model name as its tier', () => {
  for (const [model, tier] of [
    ['tier1', 'tier1'],
    ['tier2', 'tier2'],
    ['tier3', 'tier3'],
    ['haiku', 'tier1'],
    ['Sonnet', 'tier2'],
    ['opus', 'tier3'],
  ]) {
    assert.equal(tierLabel({ model, effort: 'medium' }, model).model, tier);
  }
});

void test('the effort lights 1 to 3 bars', () => {
  for (const [effort, bars] of [
    ['medium', 1],
    ['high', 2],
    ['xhigh', 3],
  ]) {
    assert.equal(tierLabel({ model: 'sonnet', effort }, 'sonnet').bars, bars, effort);
  }
});

void test('a tier at the planned tier shows no climb', () => {
  for (const model of ['haiku', 'sonnet', 'opus']) {
    assert.ok(!tierLabel({ model, effort: 'medium' }, model).climbed, model);
  }
});

void test('the climb counts the rungs above the planned tier', () => {
  for (const [model, effort, planned, climbed] of [
    ['haiku', 'high', 'haiku', 1],
    ['haiku', 'xhigh', 'haiku', 2],
    ['sonnet', 'medium', 'haiku', 3],
    ['opus', 'xhigh', 'haiku', 8],
    ['sonnet', 'high', 'sonnet', 1],
    ['opus', 'high', 'sonnet', 4],
  ]) {
    assert.equal(tierLabel({ model, effort }, planned).climbed, climbed, `${model} ${effort} from ${planned}`);
  }
});

void test('a tier below the planned tier shows no climb', () => {
  assert.ok(!tierLabel({ model: 'haiku', effort: 'xhigh' }, 'opus').climbed);
});

void test('the planned model of the board can start with a capital', () => {
  assert.equal(tierLabel({ model: 'sonnet', effort: 'medium' }, 'Haiku').climbed, 3);
});

// A round is an entry of the round history (#325): `verdict` is "pass", "fail", "soft" or "running".
const rounds = (...verdicts) => verdicts.map((verdict, i) => ({ round: i + 1, verdict }));

void test('one pip per round, in order', () => {
  assert.deepEqual(roundPips(rounds('fail', 'soft', 'fail', 'pass')), ['fail', 'soft', 'fail', 'pass']);
});

void test('the running round has its own pip', () => {
  assert.deepEqual(roundPips(rounds('fail', 'running')), ['fail', 'running']);
});

void test('a ticket with no round has no pip', () => {
  assert.deepEqual(roundPips([]), []);
});

void test('an agent that waits for the lock has its own orb pattern, not the breathing fallback (#315)', () => {
  const pattern = PATTERNS.lock;
  assert.equal(typeof pattern, 'string');
  assert.ok(pattern.length > 0);
  assert.notEqual(pattern, 'breathing');
  const others = Object.entries(PATTERNS).filter(([role]) => role !== 'lock');
  assert.ok(!others.some(([, p]) => p === pattern), `${pattern} is the pattern of another role`);
});

void test('the UI view shows every pattern of the orb engine, none more and none less', () => {
  const engine = readFileSync(path.join(import.meta.dirname, '../../../vendor/thinking-orbs/engine.es.js'), 'utf8');
  const block = /\{\s*working: "orbits",[^}]*\}/.exec(engine);
  assert.ok(block, 'the pattern map of the engine is found');
  const names = [...block[0].matchAll(/(\w+):\s*"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(ORB_PATTERNS), new Set(names));
  assert.equal(ORB_PATTERNS.length, names.length, 'no pattern is listed twice');
});
