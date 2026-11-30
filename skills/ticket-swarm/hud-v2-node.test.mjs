// The phase track and the phase line of a full ticket node. SPEC sections 4.4 and 4.5.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phaseOf } from './v2/node.mjs';

/** A ticket of the view model that is Ready, with the fields in `over`. */
const ticket = (over = {}) => ({
  n: 317,
  title: 'Ticket 317',
  state: 'Ready',
  status: 'Ready',
  phase: null,
  step: null,
  stepAt: null,
  run: null,
  planned: null,
  round: 0,
  costUsd: 0,
  tier: null,
  blockedBy: [],
  openBlockers: [],
  ...over,
});

const ago = (minutes) => new Date(Date.now() - minutes * 60e3 - 5e3).toISOString();

const running = (step, over = {}) =>
  ticket({
    state: 'running',
    status: 'In progress',
    phase: 'running',
    run: 'p312',
    round: 1,
    step,
    stepAt: ago(3),
    ...over,
  });

const track = (segments) => segments.join(' ');

// The five segments: build, merge, gates, review, land.
const STEPS = [
  ['code+test', 'build', 'active todo todo todo todo'],
  ['code', 'build', 'active todo todo todo todo'],
  ['test', 'build', 'active todo todo todo todo'],
  ['merge', 'merge', 'done active todo todo todo'],
  ['merger', 'merge', 'done active todo todo todo'],
  ['gates', 'gates', 'done done active todo todo'],
  ['review', 'review', 'done done done active todo'],
  ['squash', 'land', 'done done done done active'],
];

for (const [step, name, segments] of STEPS) {
  void test(`the step ${step} makes the ${name} segment active, and the line says its time`, () => {
    const result = phaseOf(running(step));
    assert.equal(track(result.segments), segments);
    assert.match(result.line, new RegExp(`\\b${name}\\b.*\\b3 ?m`, 'u'));
  });
}

void test('a done ticket has all five segments done and waits for nothing', () => {
  const result = phaseOf(ticket({ state: 'done', status: 'Done', phase: 'done', run: 'p312', round: 2 }));
  assert.equal(track(result.segments), 'done done done done done');
  assert.doesNotMatch(result.line, /waits|blocked/iu);
});

void test('a ticket closed on GitHub with no run is done', () => {
  const result = phaseOf(ticket({ state: 'Done', status: 'Done' }));
  assert.equal(track(result.segments), 'done done done done done');
  assert.doesNotMatch(result.line, /waits|blocked/iu);
});

void test('a blocked ticket names its blocker', () => {
  const result = phaseOf(ticket({ blockedBy: [316], openBlockers: [316] }));
  assert.equal(track(result.segments), 'todo todo todo todo todo');
  assert.match(result.line, /blocked by #316\b/u);
  assert.doesNotMatch(result.line, /slot|waits for you/u);
});

void test('a blocked ticket names each open blocker', () => {
  const { line } = phaseOf(ticket({ blockedBy: [314, 316], openBlockers: [314, 316] }));
  assert.match(line, /blocked by\b/u);
  assert.match(line, /#314\b/u);
  assert.match(line, /#316\b/u);
});

void test('a ready ticket waits for a slot', () => {
  const result = phaseOf(ticket());
  assert.equal(track(result.segments), 'todo todo todo todo todo');
  assert.match(result.line, /waits for a (?:free )?slot/u);
  assert.doesNotMatch(result.line, /blocked by|waits for you/u);
});

void test('a ticket that needs a permission waits for you, and nothing shimmers', () => {
  const result = phaseOf(running('gates', { state: 'permission', phase: 'permission' }));
  assert.equal(result.segments.length, 5);
  assert.ok(!result.segments.includes('active'), track(result.segments));
  assert.match(result.line, /waits for you/u);
  assert.doesNotMatch(result.line, /slot/u);
});

void test('a ticket planned for a person is for you, not for a slot', () => {
  const result = phaseOf(ticket({ planned: 'human' }));
  assert.equal(track(result.segments), 'todo todo todo todo todo');
  assert.match(result.line, /for you/u);
  assert.doesNotMatch(result.line, /slot/u);
});

for (const phase of ['blocked', 'exhausted', 'critical']) {
  void test(`a ticket that stopped as ${phase} has no active segment and waits for no slot`, () => {
    const result = phaseOf(ticket({ state: phase, status: 'In progress', phase, run: 'p312', round: 3 }));
    assert.equal(result.segments.length, 5);
    assert.ok(!result.segments.includes('active'), track(result.segments));
    assert.match(result.line, /stopped|waits for you/u);
    assert.doesNotMatch(result.line, /slot/u);
  });
}

void test('the function does not change its input', () => {
  const input = running('review');
  const copy = structuredClone(input);
  phaseOf(input);
  assert.deepEqual(input, copy);
});
