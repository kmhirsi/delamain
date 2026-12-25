import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, settle } from '../agents/agent-test-dom.mjs';

const { contractFor } = await import('./contract.mjs');
const { apart, uiEmpty, uiRows } = await import('./lens-ui.mjs');
const { awayBanner } = await import('./contract-away.mjs');
const { verdictEl, worstPart } = await import('./verdict.mjs');

const nothing = () => {};

const contextAt = (done) => ({ feature: { n: 7, done, landing: null }, phase: null });

test('the contract is read once for each state of the feature, and an error is said', async () => {
  let refuse = false;
  const calls = fakeFetch({
    'GET /contract': () => (refuse ? { status: 500, body: { error: 'No git' } } : { screens: [] }),
  });
  const drawn = [];
  const again = () => drawn.push(1);

  assert.equal(contractFor(contextAt(0), again).loading, true);
  await settle();
  const first = contractFor(contextAt(0), again);
  assert.deepEqual([first.loading, first.contract, first.version], [false, { screens: [] }, 1]);
  assert.equal(calls.length, 1);
  refuse = true;
  contractFor(contextAt(1), again);
  await settle();
  const later = contractFor(contextAt(1), again);
  assert.equal(calls.length, 2);
  assert.deepEqual(later.contract, { screens: [] });
  assert.match(later.error, /No git/u);
  assert.equal(drawn.length, 2);
});

test('two pictures are apart by the share of the points that differ to the eye', () => {
  const plain = [10, 10, 10, 255, 10, 10, 10, 255];

  assert.equal(apart(plain, [12, 10, 10, 255, 10, 20, 10, 255]), 0);
  assert.equal(apart(plain, [10, 10, 10, 255, 10, 90, 10, 255]), 0.5);
});

const screen = (id, more) => ({ id, name: id, target: 'web-pc', agreed: `/a/${id}`, built: null, failed: 0, ...more });
const shot = (id, more) => ({ id, name: id, scheme: 'light', before: null, after: `/b/${id}`, same: false, ...more });

test('the agreed screens come first, then the walked ones that changed, then the rest', () => {
  const screens = [screen('a'), screen('b', { built: '/b/b' }), screen('c', { built: '/b/c', failed: 2 })];
  const shots = { rows: [shot('same', { same: true, before: '/b/old' }), shot('new')] };

  assert.deepEqual(
    uiRows({ screens, shots }, nothing).map(({ id, say }) => [id, say]),
    [
      ['screen/a', 'Not built yet'],
      ['screen/b', 'Built'],
      ['screen/c', '2 off'],
      ['new', 'New'],
      ['same', 'Same'],
    ],
  );
});

const idsOf = (rows) => uiRows({ screens: [], shots: { rows } }, nothing).map(({ id }) => id);

test('the walked screens are those of the theme in use, or the others when it has none', () => {
  assert.deepEqual(idsOf([shot('light'), shot('dark', { scheme: 'dark' })]), ['light']);
  assert.deepEqual(idsOf([shot('dark', { scheme: 'dark' })]), ['dark']);
});

const emptyWords = ([phase, shots]) =>
  uiEmpty({ feature: { landing: { shots } }, phase }).querySelector('h2').textContent;

test('the UI view of a feature says why it has no screen to show', () => {
  assert.deepEqual(
    [
      [null, null],
      ['run', { state: 'run' }],
      ['ready', { state: 'failed' }],
      ['ready', { state: 'done' }],
    ].map(emptyWords),
    [
      'No agreed screen in this folder',
      'The screens are walked now',
      'The screens could not be walked',
      'No screen changed',
    ],
  );
});

const contextOf = (info) => ({ feature: { n: 7 }, info });

test('a feature that runs in another folder says that its contract is there', () => {
  const away = { branch: null, impact: null, screens: [] };
  const elsewhere = contextOf({ kind: 'live' });
  const told = awayBanner(away, elsewhere);

  assert.equal(told.getAttribute('role'), 'alert');
  assert.match(told.textContent, /#7 runs in another folder, and its contract is there/u);
  assert.match(told.textContent, /parent\/7/u);
  assert.equal(awayBanner({ ...away, branch: 'parent/7' }, elsewhere), null);
  assert.equal(awayBanner({ ...away, impact: {} }, elsewhere), null);
  assert.equal(awayBanner(away, contextOf({ kind: 'live', live: true })), null);
  assert.equal(awayBanner(away, contextOf({ kind: 'planned' })), null);
});

test('the verdict shows with its tone, and a feature with no contract has none', () => {
  const el = verdictEl({ state: 'broken', words: '1 of 5 agreed things is missing' });

  assert.equal(el.dataset.tone, 'red');
  assert.match(el.textContent, /1 of 5 agreed things is missing/u);
  const inPart = verdictEl({ state: 'respected', words: '1 could not be checked', counts: { unknown: 1 } });
  assert.notEqual(inPart.getAttribute('data-tone'), 'green');
  assert.equal(verdictEl({ state: 'none', words: '' }), null);
  assert.equal(verdictEl(undefined), null);
});

test('Look leads to the view that has the most to look at, else to Architecture', () => {
  const good = { state: 'respected' };
  const items = { code: [good], story: [good, { state: 'missing' }], ui: [{ state: 'waiting' }] };

  assert.equal(worstPart(items), 'story');
  assert.equal(worstPart({ code: [good], story: [good], ui: [] }), 'code');
});
