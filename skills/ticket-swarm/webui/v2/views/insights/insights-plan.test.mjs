// The Insights view draws the usage per Provider (Plan usage), the spend columns and the lock waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insights } from '../../../insights/webui-insights.mjs';
import { all, drawInsights, settle } from '../../../../fixtures/insights-dom.mjs';
import { loopWhile } from '../../../../runner/loop/loop-while.mjs';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOON1 = Date.parse('2026-11-10T12:00:00Z');
const NOON2 = Date.parse('2026-11-12T12:00:00Z');
const at = (ms) => new Date(ms).toISOString();

/** One record of `locks.jsonl`. */
const lockRecord = (ms, waitedMs, over = {}) => ({
  t: at(ms),
  name: 'gates',
  ticket: 1,
  by: 'runner',
  role: null,
  waitedMs,
  heldMs: 1000,
  cmd: 'npm test',
  ...over,
});

const LOCKS = [
  lockRecord(NOON1, 60_000),
  lockRecord(NOON1 + 60e3, 120_000, { name: 'browser', by: 'agent', role: 'coder' }),
  lockRecord(NOON2, 30_000, { ticket: null }),
];

const RESET_CLAUDE = '2026-11-12T17:00:00.000Z';
const RESET_AGY = '2026-11-13T09:00:00.000Z';
const limit = (utilization, resetsAt) => ({ status: 'allowed', utilization, resetsAt });
const run = (ms, over) => ({ t: at(ms), key: 'p1', ticket: 1, role: 'coder', ...over });
const twoProviders = ({ claudeReset = RESET_CLAUDE, agyReset = RESET_AGY } = {}) => [
  run(NOON2, { model: 'haiku', costUsd: 1, usage: { input: 10 }, rateLimit: limit(0.99, claudeReset) }),
  run(NOON2 + 1000, {
    provider: 'claude',
    model: 'sonnet',
    costUsd: 2,
    usage: { input: 20 },
    rateLimit: limit(0.4, claudeReset),
  }),
  run(NOON2 + 2000, {
    provider: 'antigravity',
    model: 'gemini',
    costUsd: 5,
    usage: { input: 70 },
    rateLimit: limit(0.8, agyReset),
  }),
];

/** The texts and the attribute values (tooltips, labels) of an element and all it holds. */
const wordsOf = (el) =>
  `${el.textContent} ${all(el)
    .flatMap((e) => Array.from(e.attrs.values()))
    .join(' ')}`;

/** Draw the Insights view on `usageRecords` for `range`; returns the root element. */
const draw = (t, usageRecords, range, locks = []) =>
  drawInsights(
    t,
    () => import('./insights.mjs'),
    { ...insights({ usage: usageRecords, locks, from: NOON1, to: NOON2 + DAY }), previous: null },
    range,
  );

/** The smallest element that is headed 'Plan usage' and names both Providers. */
function planBlock(el) {
  const found = all(el).filter((e) => [/plan usage/iu, /claude/iu, /antigravity/iu].every((r) => r.test(wordsOf(e))));
  const block = found.toSorted((a, b) => all(a).length - all(b).length)[0];
  assert.ok(block, 'a Plan usage block names both Providers');
  return block;
}

/** The bars of the block: meters, else the outermost elements of a Provider, else list items. */
function barsOf(block) {
  const meters = all(block).filter(
    (e) => ['METER', 'PROGRESS'].includes(e.tagName) || ['meter', 'progressbar'].includes(e.getAttribute('role')),
  );
  if (meters.length > 0) {
    return meters;
  }
  const marked = all(block).filter((e) => e.attrs.has('data-provider') && !e.parentElement?.attrs.has('data-provider'));
  return marked.length > 0 ? marked : all(block).filter((e) => e.tagName === 'LI');
}

void test('the Plan usage block is at the top, with one bar per Provider and the merged spend', async (t) => {
  const el = await draw(t, twoProviders(), '7d');
  const block = planBlock(el);
  assert.equal(barsOf(block).length, 2, 'one bar per Provider');
  const words = wordsOf(block);
  assert.match(words, /40\s?%/u, 'the used share of claude');
  assert.match(words, /80\s?%/u, 'the used share of antigravity');
  assert.match(words, /\$8(\.00)?(?!\d)/u, 'the merged spend of the range');
  const page = el.textContent;
  assert.ok(page.search(/plan usage/iu) < page.indexOf('Spend per day'), 'the block comes before the charts');
});

void test('the Plan usage block shows the reset time of a Provider', async (t) => {
  const first = await draw(t, twoProviders(), '24h');
  const before = wordsOf(planBlock(first));
  const later = twoProviders({ agyReset: '2026-11-19T21:30:00.000Z' });
  const second = await draw(t, later, '30d');
  assert.notEqual(wordsOf(planBlock(second)), before, 'another reset time changes the block');
});

void test('the toggle switches the spend columns between stacking by Provider and by model', async (t) => {
  const el = await draw(t, twoProviders(), 'all');
  const stack = () =>
    all(el)
      .find((e) => e.attrs.has('data-stack'))
      ?.getAttribute('data-stack');
  assert.equal(stack(), 'provider', 'the columns stack by Provider first');
  const controls = () =>
    all(el).filter(
      (e) =>
        ['BUTTON', 'INPUT'].includes(e.tagName) && !/table-toggle/u.test(e.className) && !/retro/iu.test(e.textContent),
    );
  const switchTo = async (want) => {
    for await (const i of loopWhile((n) => n < controls().length && stack() !== want)) {
      const control = controls()[i];
      for await (const type of control.tagName === 'INPUT' ? ['click', 'change'] : ['click']) {
        if (stack() !== want) {
          for (const fn of control.listeners.get(type) ?? []) {
            fn({ type, target: control, currentTarget: control, preventDefault: () => {} });
          }
          await settle();
        }
      }
    }
    assert.equal(stack(), want, `a toggle stacks by ${want}`);
  };
  await switchTo('model');
  await switchTo('provider');
});

void test('the Insights view has a Waiting for locks block only when a wait is recorded', async (t) => {
  const none = await draw(t, twoProviders(), '7d');
  assert.doesNotMatch(wordsOf(none), /waiting for locks/iu);
  // The view keeps the numbers of a range for 30 s, and an earlier test drew 30d.
  const later = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => later);
  const some = await draw(t, twoProviders(), '30d', LOCKS);
  assert.match(wordsOf(some), /waiting for locks/iu);
});
