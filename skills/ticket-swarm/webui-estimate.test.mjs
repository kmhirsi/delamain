// Draft warnings and the cost estimate of a draft (SPEC 5.5): pure functions, no tracker or process.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, warnings } from './webui-draft.mjs';

const SEAM = 'A test calls publishDraft with a fake exec and checks the argument lists.';
const ITEMS = (n) => Array.from({ length: n }, (_, i) => `Item ${i + 1} holds.`);
/** A draft ticket, its body with a `## Test seam` and a `## Acceptance criteria` section. */
const draft = ({ testSeam = SEAM, acceptance = ['One item holds.'], ...over } = {}) => ({
  title: 'Draft',
  model: 'sonnet',
  ...over,
  body: ['## Test seam', testSeam, '', '## Acceptance criteria', ...acceptance.map((a) => `- [ ] ${a}`)].join('\n'),
});
const lesson = (over = {}) => ({ id: 'l1', title: 'Ticket too large', status: 'applied', scope: 'repo', ...over });
const past = (model, costUsd, rounds) => ({ model, costUsd, rounds });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const isText = (w) => typeof w === 'string' && w.length > 0;

void test('a ticket with a test seam and few items has no warning', () => {
  assert.deepEqual(warnings(draft(), []), []);
});

void test('a ticket with no test seam warns test seam is vague', () => {
  for (const testSeam of ['', '   ']) {
    const texts = warnings(draft({ testSeam }), []);
    assert.ok(texts.includes('test seam is vague'));
  }
  const noSection = { title: 'Draft', model: 'sonnet', body: '## Acceptance criteria\n- [ ] One item holds.' };
  assert.ok(warnings(noSection, []).includes('test seam is vague'));
});

void test('a ticket with a test seam does not warn test seam is vague', () => {
  assert.ok(!warnings(draft(), []).includes('test seam is vague'));
});

void test('six acceptance items are not too large', () => {
  const texts = warnings(draft({ acceptance: ITEMS(6) }), []);
  assert.ok(!texts.includes('too large: split'));
});

void test('more than six acceptance items warns too large: split', () => {
  const texts = warnings(draft({ acceptance: ITEMS(7) }), []);
  assert.ok(texts.includes('too large: split'));
});

void test('an applied lesson adds its warnings', () => {
  const bare = draft({ testSeam: '' });
  const plain = warnings(bare, []);
  const withLesson = warnings(bare, [lesson()]);
  assert.ok(withLesson.length > plain.length, 'the applied lesson adds at least one warning');
  assert.ok(withLesson.every((w) => isText(w)));
});

void test('a lesson that is not applied adds no warning', () => {
  const fresh = lesson({ status: 'new' });
  assert.deepEqual(warnings(draft(), [fresh]), warnings(draft(), []));
});

void test('the estimate is the mean cost and rounds of past tickets with the same model', () => {
  const history = [past('sonnet', 1, 2), past('sonnet', 3, 4), past('haiku', 100, 100)];
  const result = estimate([{ model: 'sonnet' }], history);
  assert.ok(result, 'an estimate is given');
  near(result.costUsd, 2);
  near(result.rounds, 3);
});

void test('the estimate sums the means of the draft tickets', () => {
  const history = [past('sonnet', 1, 2), past('sonnet', 3, 4)];
  const result = estimate([{ model: 'sonnet' }, { model: 'sonnet' }], history);
  assert.ok(result, 'an estimate is given');
  near(result.costUsd, 4);
  near(result.rounds, 6);
});

void test('the estimate is null when there is no past ticket with the same model', () => {
  assert.equal(estimate([{ model: 'opus' }], [past('sonnet', 1, 2)]), null);
});

void test('the estimate is null when there is no history', () => {
  assert.equal(estimate([{ model: 'haiku' }], []), null);
});
