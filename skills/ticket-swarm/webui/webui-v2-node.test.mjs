// The phase track and the phase line of a full ticket node. SPEC sections 4.4 and 4.5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './v2/agent-test-dom.mjs';
import { coinState, gatesOf, phaseOf, started, ticketNode } from './v2/node.mjs';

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

void test('a ticket that nobody took up has no phase track; a running or finished one has', () => {
  for (const look of ['blocked', 'held', 'ready']) {
    assert.equal(started(ticket(), look), false, look);
  }
  for (const look of ['progress', 'review', 'needs', 'stopped', 'done']) {
    assert.equal(started(ticket(), look), true, look);
  }
  assert.equal(started(running('gates', { phase: 'resume' }), 'ready'), true, 'a ticket that resumes was taken up');
});

void test('a ticket gates the open tickets behind it, through any chain, and not the done ones', () => {
  const tickets = [
    ticket({ n: 1 }),
    ticket({ n: 2, blockedBy: [1] }),
    ticket({ n: 3, blockedBy: [2, 1] }),
    ticket({ n: 4, blockedBy: [3], state: 'Done', status: 'Done' }),
    ticket({ n: 5 }),
  ];
  assert.equal(gatesOf(tickets[0], tickets), 2);
  assert.equal(gatesOf(tickets[2], tickets), 0);
  assert.equal(gatesOf(tickets[4], tickets), 0);
});

void test('a person ticket has a coin, amber once it is ready; an agent ticket and a done one have none', () => {
  const human = ticket({ n: 1, planned: 'human' });
  const after = ticket({ n: 2, blockedBy: [1] });
  assert.deepEqual(coinState(human, 'blocked', [human, after]), { due: false, gates: 1 });
  assert.deepEqual(coinState(human, 'held', [human]), { due: true, gates: 0 });
  assert.equal(coinState(human, 'done', [human]), null);
  assert.equal(coinState(ticket({ n: 3 }), 'ready', []), null);
});

void test('the function does not change its input', () => {
  const input = running('review');
  const copy = structuredClone(input);
  phaseOf(input);
  assert.deepEqual(input, copy);
});

// The places of a ticket (SPEC 5.10).
const PLACES = [
  { part: 'Rendering', area: 'Camera', files: ['src/camera.mjs'], interface: false },
  { part: 'Saves', area: 'Slots', files: ['src/slots.mjs'], interface: true },
];

/** The text of the node of `one`. */
const nodeText = (one) =>
  ticketNode(one, { feature: { n: 312, tickets: [one] }, model: {}, selected: null }).textContent;

const done = (over = {}) => ticket({ state: 'done', status: 'Done', phase: 'done', run: 'p312', round: 2, ...over });

void test('a node in progress shows each of its places as Part › Area', () => {
  const text = nodeText(running('code', { places: PLACES }));
  assert.match(text, /Rendering › Camera/u);
  assert.match(text, /Saves › Slots/u);
});

void test('a node in review shows its places', () => {
  const text = nodeText(running('review', { places: PLACES }));
  assert.match(text, /Rendering › Camera/u);
  assert.match(text, /Saves › Slots/u);
});

void test('a node with no places shows nothing extra', () => {
  const plain = nodeText(running('code'));
  assert.equal(nodeText(running('code', { places: [] })), plain);
  assert.doesNotMatch(plain, /›|undefined/u);
});

void test('a done node shows nothing extra', () => {
  assert.equal(nodeText(done({ places: PLACES })), nodeText(done()));
});
