import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, find } from '../agents/agent-test-dom.mjs';

const { drawLimits, featureLimits, repoLimits, steers } = await import('./limits-box.mjs');
const { dropFailed, refusalOf } = await import('./limit-asks.mjs');

const modelOf = ({ agents = 16, busy = 0, gates = 1, files = null } = {}) => ({
  limits: {
    agents: { now: agents, max: 32, busy },
    slots: { now: 2, max: 8 },
    tests: { cpus: 8, gates: { now: gates, max: 16, busy: 0 }, files: { now: files, max: 16 } },
  },
});
const featureOf = (n, { agents = {}, tests = {} } = {}) => ({
  feature: {
    n,
    done: 1,
    total: 3,
    limits: {
      agents: { now: 2, pending: null, max: 8, busy: 0, ...agents },
      tests: { now: null, max: 16, busy: 0, ...tests },
    },
  },
  info: { kind: 'planned', live: false },
  phase: null,
  publish: null,
});
const labelled = (el, label) => find(el, (c) => c.getAttribute('aria-label') === label);

function boxOf(limitsNow, caption = null) {
  const el = document.createElement('div');
  const draw = () => drawLimits(el, limitsNow(), { caption, again: draw });
  draw();
  return { el, draw };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('all features have one number for the agents and one for the test runs, with what is at work', () => {
  const { el } = boxOf(() => repoLimits(modelOf({ busy: 5 })), 'All features');

  assert.equal(el.textContent, 'All featuresAgents−16+5 at workTest runs−1+');
  assert.equal(labelled(el, 'Test runs for all features: one less').disabled, true);
});

test('a feature that never ran has its own numbers, and its test runs start at the number for all', () => {
  const { el } = boxOf(() => featureLimits(featureOf(7), modelOf({ gates: 3, files: 2 })));

  assert.equal(el.textContent, 'Agents−2+Test runs−3+');
});

test('a step asks for the feature alone, shows at once, and stays the same element', async () => {
  const calls = fakeFetch({ 'POST /action': () => ({ ok: true }) });
  let now = 2;
  const { el, draw } = boxOf(() => featureLimits(featureOf(21, { agents: { now } }), modelOf({ gates: 4, files: 2 })));
  const more = labelled(el, 'Agents for #21: one more');
  more.fire('click');
  assert.match(el.textContent, /^Agents−3\+/u);
  assert.equal(more.disabled, false);
  await tick();
  labelled(el, 'Test runs for #21: one less').fire('click');
  await tick();
  now = 3;
  draw();

  assert.equal(labelled(el, 'Agents for #21: one more'), more);
  assert.deepEqual(
    calls.map(({ body }) => body),
    [
      { key: 'p21', action: 'slots', args: { k: 3 } },
      { key: null, action: 'testSlots', args: { gates: 3, run: 'p21' } },
    ],
  );
});

test('a feature that asks for more than all features may have says which number wins', () => {
  const own = featureOf(7, { agents: { now: 6 }, tests: { now: 2 } });
  const { el } = boxOf(() => featureLimits(own, modelOf({ agents: 4 })));

  assert.match(el.textContent, /6\+4 for all features.*2\+1 for all features/u);
});

test('more test files than the PC runs well is said on the number for all features', () => {
  const { el } = boxOf(() => repoLimits(modelOf({ gates: 2 })));

  assert.match(el.textContent, /Test runs−2\+Too many for this PC/u);
});

test('a change that is refused goes back and says why, for a while', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  fakeFetch({ 'POST /action': () => ({ status: 409, body: { error: 'The run is over.' } }) });
  const { el } = boxOf(() => featureLimits(featureOf(31), modelOf()));
  labelled(el, 'Agents for #31: one more').fire('click');
  await tick();

  assert.match(el.textContent, /^Agents−2\+.*Not changed: The run is over\.$/u);
  t.mock.timers.tick(8000);
  assert.equal(el.querySelector('.ex-refused').hidden, true);
});

test('a change that was accepted but never came goes back too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  fakeFetch({ 'POST /action': () => ({ ok: true }) });
  const { el } = boxOf(() => featureLimits(featureOf(41), modelOf()));
  labelled(el, 'Agents for #41: one more').fire('click');
  await tick();
  assert.match(el.textContent, /^Agents−3\+/u);
  t.mock.timers.tick(45_000);

  assert.match(el.textContent, /^Agents−2\+.*Not changed: the command did not work\.$/u);
});

test('presses that come while a change is sent wait, and only the last number follows', async () => {
  const calls = fakeFetch({ 'POST /action': () => ({ ok: true }) });
  const { el } = boxOf(() => featureLimits(featureOf(51), modelOf()));
  const more = labelled(el, 'Agents for #51: one more');
  more.fire('click');
  more.fire('click');
  more.fire('click');
  await tick();

  assert.deepEqual(
    calls.map(({ body }) => body.args.k),
    [3, 5],
  );
  assert.match(el.textContent, /^Agents−5\+/u);
});

test('a command that failed gives the old number back at once', async () => {
  fakeFetch({ 'POST /action': () => ({ ok: true }) });
  const { el, draw } = boxOf(() => featureLimits(featureOf(61), modelOf()));
  labelled(el, 'Agents for #61: one more').fire('click');
  await tick();
  assert.match(el.textContent, /^Agents−3\+/u);
  dropFailed((action) => (action === 'slots' ? 1 : 0), draw);
  draw();

  assert.match(el.textContent, /^Agents−2\+.*Not changed: the command did not work\.$/u);
});

test('a refusal is short', () => {
  assert.equal(refusalOf('x'.repeat(300)).length, 'Not changed: '.length + 110);
});

test('only a feature with work left, that runs here, has the controls', () => {
  const own = featureOf(7);

  assert.equal(steers(own), true);
  assert.equal(steers({ ...own, phase: 'ready' }), false);
  assert.equal(steers({ ...own, info: { kind: 'live', live: false } }), false);
  assert.equal(steers({ ...own, info: { kind: 'live', live: true } }), true);
  assert.equal(steers({ ...own, feature: { ...own.feature, done: 3 } }), false);
  assert.equal(steers({ ...own, feature: { ...own.feature, limits: undefined } }), false);
});
