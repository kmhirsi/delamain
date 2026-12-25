import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find } from '../agents/agent-test-dom.mjs';

const { crowdOf, limitsAsked, limitsBlock, limitsField } = await import('./limits.mjs');
const { delegateModel, delegateRequest } = await import('./delegate.mjs');

const modelOf = (feature = {}) => ({
  features: [{ n: 7, ...feature }],
  limits: {
    agents: { now: 16, max: 32 },
    slots: { now: 2, max: 8 },
    tests: { cpus: 8, gates: { now: 1, max: 16 }, files: { now: null, max: 16 } },
  },
});
const labelled = (el, label) => find(el, (c) => c.getAttribute('aria-label') === label);
const own = (agents, tests) => ({ limits: { agents, tests } });
const askedBy = (picked, model = modelOf()) => delegateRequest(delegateModel(7, model, picked)).limits;

test('before a run the dialog shows the agents, the gates and the test files it will start with', () => {
  const { textContent } = limitsBlock(limitsField(modelOf(), 7, {}), () => {});

  assert.match(textContent, /Agents at once−2\+/u);
  assert.match(textContent, /Test runs at once−1\+/u);
  assert.match(textContent, /Test files per test runauto−auto \(16\)\+/u);
});

test('a feature that ran before starts with the agents it had', () => {
  assert.equal(limitsField(modelOf(own({ now: 5 }, { now: 3 })), 7, {}).rows[0].value, 5);
  assert.equal(limitsField(modelOf(own({ now: 5, pending: 6 }, { now: 3 })), 7, {}).rows[0].value, 6);
  assert.equal(limitsField(modelOf(own({ now: 5 }, { now: 3 })), 7, {}).rows[1].value, 3);
});

test('a step gives the new number, and stops at one and at the most', () => {
  const asked = [];
  const draw = (picked) => limitsBlock(limitsField(modelOf(), 7, picked), (values) => asked.push(values));
  labelled(draw({}), 'Agents at once: one more').fire('click');
  labelled(draw({ gates: 3 }), 'Test runs at once: one less').fire('click');
  labelled(draw({ files: 4 }), 'Test files per test run: the default').fire('click');

  assert.deepEqual(asked, [{ slots: 3 }, { gates: 2 }, { files: 'default' }]);
  assert.equal(labelled(draw({}), 'Test runs at once: one less').disabled, true);
  assert.equal(labelled(draw({ slots: 8 }), 'Agents at once: one more').disabled, true);
});

test('the start sends only the numbers that changed', () => {
  assert.equal(askedBy({}), undefined);
  assert.equal(askedBy({ limits: { slots: 2, files: 'default' } }), undefined);
  assert.deepEqual(askedBy({ limits: { slots: 6, gates: 2, files: 4 } }), { slots: 6, gates: 2, files: 4 });
  assert.equal(limitsAsked(null), undefined);
});

const crowd = (picked) => limitsField(modelOf(), 7, picked).crowd;

test('more tests than the machine runs well is said before the start', () => {
  assert.equal(crowd({}), null);
  assert.equal(crowd({ gates: 2 }), null);
  assert.equal(
    crowdOf({ gates: 2, files: null, cpus: 8 }),
    '2 test runs of 16 files are more than the 16 this PC runs well',
  );
});

test('a number over the limit for all features says which one wins', () => {
  const { textContent } = limitsBlock(limitsField(modelOf(), 7, { gates: 2 }), () => {});

  assert.match(textContent, /Test runs at once1 for all features−2\+/u);
  assert.doesNotMatch(textContent, /Agents at once\d+ for all/u);
});

test('a model without limits has no block', () => {
  assert.equal(limitsField({}, 7, {}), null);
});
