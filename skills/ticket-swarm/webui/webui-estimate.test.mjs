// Draft warnings and the cost estimate of a draft (SPEC 5.5): pure functions, no tracker or process.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate } from './webui-draft.mjs';
import { warnings } from './webui-draft-hints.mjs';

const SEAM = 'A test calls publishDraft with a fake exec and checks the argument lists.';
const ITEMS = (n) => Array.from({ length: n }, (_, i) => `Item ${i + 1} holds.`);
const DOCS = 'Update `docs/SPEC.md` and `README.md`.';
const CODE = 'Edit `skills/ticket-swarm/webui/webui-draft-hints.mjs`.';
/** A draft ticket, its body with a `## What to build`, a `## Test seam` and a `## Acceptance criteria` section. */
const draft = ({ testSeam = SEAM, acceptance = ['One item holds.'], what = 'Change the webui.', ...over } = {}) => ({
  title: 'Draft',
  model: 'sonnet',
  ...over,
  body: [
    '## What to build',
    what,
    '',
    '## Test seam',
    testSeam,
    '',
    '## Acceptance criteria',
    ...acceptance.map((a) => `- [ ] ${a}`),
  ].join('\n'),
});
/** A ticket body with no `## Test seam` section, only the given lines and one acceptance item. */
const noSeam = (what = 'Change the webui.') => ({
  title: 'Draft',
  model: 'sonnet',
  body: `## What to build\n${what}\n\n## Acceptance criteria\n- [ ] One item holds.`,
});
const lesson = (over = {}) => ({ id: 'l1', title: 'Ticket too large', status: 'applied', scope: 'repo', ...over });
const seamLesson = (over = {}) => lesson({ id: 'l2', title: 'Test seam is vague', ...over });
const past = (model, costUsd, rounds) => ({ model, costUsd, rounds });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const isWarning = (w) => typeof w?.kind === 'string' && typeof w?.text === 'string' && w.text.length > 0;
const kindsOf = (ticket, lessons = []) => warnings(ticket, lessons).map((w) => w.kind);
const countOf = (list, kind) => list.filter((k) => k === kind).length;

void test('a ticket with a test seam and few items has no warning', () => {
  assert.deepEqual(warnings(draft(), []), []);
});

void test('a body with no Test seam section and no Tests none line gives one no-seam warning', () => {
  const result = warnings(noSeam(), []);
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, 'no-seam');
  assert.equal(result[0].text, 'No test seam');
  assert.ok(isWarning(result[0]));
});

void test('a Test seam heading with only blank lines under it gives one empty-seam warning', () => {
  for (const testSeam of ['', '   ']) {
    const result = warnings(draft({ testSeam }), []);
    assert.equal(result.length, 1);
    assert.equal(result[0].kind, 'empty-seam');
    assert.equal(result[0].text, 'Test seam is empty');
  }
  const blankLines = {
    title: 'Draft',
    model: 'sonnet',
    body: '## Test seam\n\n\n## Acceptance criteria\n- [ ] One item holds.',
  };
  assert.deepEqual(kindsOf(blankLines), ['empty-seam']);
});

void test('a body with the line Tests: none gives no seam warning', () => {
  const body = {
    title: 'Draft',
    model: 'sonnet',
    body: '## Acceptance criteria\n- [ ] One item holds.\n\nTests: none',
  };
  assert.deepEqual(warnings(body, []), []);
});

void test('a ticket whose named files are all docs, with no seam, gives docs-only and not no-seam', () => {
  const result = warnings(noSeam(DOCS), []);
  assert.deepEqual(
    result.map((w) => w.kind),
    ['docs-only'],
  );
  assert.equal(result[0].text, 'Docs only: say Tests: none');
  assert.ok(isWarning(result[0]));
  assert.deepEqual(kindsOf(draft({ testSeam: '', what: DOCS })), ['docs-only']);
});

void test('a ticket that says it is docs only, with no seam, gives docs-only', () => {
  assert.deepEqual(kindsOf(noSeam('This ticket is docs only.')), ['docs-only']);
});

void test('a ticket that names a code file, with no seam, gives no-seam and not docs-only', () => {
  assert.deepEqual(kindsOf(noSeam(CODE)), ['no-seam']);
  assert.deepEqual(kindsOf(noSeam(`${DOCS} ${CODE}`)), ['no-seam']);
});

void test('six acceptance items are not too large', () => {
  assert.ok(!kindsOf(draft({ acceptance: ITEMS(6) })).includes('too-large'));
});

void test('more than six acceptance items gives too-large naming the split', () => {
  const result = warnings(draft({ acceptance: ITEMS(7) }), []);
  assert.deepEqual(
    result.map((w) => w.kind),
    ['too-large'],
  );
  assert.equal(result[0].text, 'Too large: split');
  assert.ok(isWarning(result[0]));
});

void test('an applied test-seam lesson gives a lesson warning naming the lesson when the seam is missing', () => {
  const result = warnings(draft({ testSeam: '' }), [seamLesson()]);
  const found = result.filter((w) => w.kind === 'lesson');
  assert.equal(found.length, 1);
  assert.ok(found[0].text.includes('Test seam is vague'), 'the text names the lesson');
  assert.equal(typeof found[0].lesson, 'string');
  assert.ok(isWarning(found[0]));
});

void test('an applied test-seam lesson adds no lesson warning to a ticket with a good seam', () => {
  assert.deepEqual(warnings(draft(), [seamLesson()]), []);
});

void test('a lesson that is not applied adds nothing', () => {
  const fresh = seamLesson({ status: 'new' });
  assert.deepEqual(warnings(draft({ testSeam: '' }), [fresh]), warnings(draft({ testSeam: '' }), []));
  assert.deepEqual(warnings(noSeam(), [fresh]), warnings(noSeam(), []));
});

void test('each kind appears once, and each applied lesson gives its own lesson warning', () => {
  const result = warnings(
    {
      title: 'Draft',
      model: 'sonnet',
      body: `## What to build\n${CODE}\n\n## Acceptance criteria\n${ITEMS(7)
        .map((i) => `- [ ] ${i}`)
        .join('\n')}`,
    },
    [seamLesson(), seamLesson({ id: 'l3', title: 'Name the test seam' })],
  );
  const kinds = result.map((w) => w.kind);
  assert.equal(countOf(kinds, 'no-seam'), 1);
  assert.equal(countOf(kinds, 'too-large'), 1);
  assert.equal(countOf(kinds, 'lesson'), 2);
  assert.equal(new Set(result.map((w) => w.text)).size, result.length);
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
