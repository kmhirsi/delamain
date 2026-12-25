import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStream, overLimit, usageLine, parseUsageText, windowCounts, windowModel } from './usage.mjs';

const NOW = Date.UTC(2026, 10, 28, 0, 0);
const sec = (ms) => Math.floor(ms / 1000);
const info = (fiveHour, sevenDay) => ({
  rateLimitType: 'five_hour',
  utilization: fiveHour,
  unifiedWindows: {
    five_hour: { utilization: fiveHour, resetsAt: sec(NOW + 3600e3) },
    seven_day: { utilization: sevenDay, resetsAt: sec(NOW + 3 * 86_400e3) },
  },
});

void test('parseStream takes the result line and the last rate-limit info', () => {
  const out = [
    '{"type":"system","subtype":"init"}',
    JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info(0.5, 0.1) }),
    'not json',
    JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info(0.96, 0.2) }),
    JSON.stringify({ type: 'result', structured_output: { x: 1 }, total_cost_usd: 0.5 }),
  ].join('\n');
  const { result, limit } = parseStream(out);
  assert.deepEqual(result.structured_output, { x: 1 });
  assert.equal(limit.unifiedWindows.five_hour.utilization, 0.96);
});

void test('parseStream on a cut-off stream has no result', () => {
  assert.equal(parseStream('{"type":"assistant"}\n{"type":"res').result, null);
});

void test('overLimit is null under the threshold', () => {
  assert.equal(overLimit(info(0.94, 0.5), 95, NOW), null);
  assert.equal(overLimit(null, 95, NOW), null);
});

void test('overLimit names the window at the threshold', () => {
  assert.deepEqual(overLimit(info(0.95, 0.2), 95, NOW), {
    window: 'five_hour',
    percent: 95,
    resetsAt: sec(NOW + 3600e3) * 1000,
  });
});

void test('overLimit waits for the window that resets last when both are over', () => {
  assert.equal(overLimit(info(0.99, 1), 95, NOW).window, 'seven_day');
});

void test('overLimit pauses a weekly window at 100 only', () => {
  assert.equal(overLimit(info(0.2, 0.99), 95, NOW), null);
  assert.equal(overLimit(info(0.99, 0.99), 95, NOW).window, 'five_hour');
  assert.equal(overLimit(info(0.2, 1), 95, NOW).window, 'seven_day');
});

void test('overLimit ignores a window whose reset time has passed', () => {
  assert.equal(overLimit(info(0.99, 0.1), 95, NOW + 2 * 3600e3), null);
});

void test('overLimit reads a single-window info with no unified windows', () => {
  const one = { rateLimitType: 'five_hour', utilization: 0.97, resetsAt: sec(NOW + 60e3) };
  assert.equal(overLimit(one, 95, NOW).window, 'five_hour');
});

void test('parseUsageText reads each window of the /usage text', () => {
  const now = new Date(2026, 10, 28, 0, 30).getTime();
  const text = [
    'You are currently using your subscription to power your Claude Code usage',
    '',
    'Current session: 99% used · resets Nov 28, 1:10am (Europe/Zurich)',
    'Current week (all models): 24% used · resets Dec 3, 1am (Europe/Zurich)',
    "What's contributing",
  ].join('\n');
  const u = parseUsageText(text, now);
  assert.equal(u.unifiedWindows.session.utilization, 0.99);
  assert.equal(u.unifiedWindows.session.resetsAt * 1000, new Date(2026, 10, 28, 1, 10).getTime());
  assert.equal(u.unifiedWindows['week (all models)'].resetsAt * 1000, new Date(2026, 11, 3, 1, 0).getTime());
  assert.equal(overLimit(u, 95, now).window, 'session');
});

void test('parseUsageText reads the windows that say how far into them we are', () => {
  const now = new Date(2026, 11, 19, 11, 34).getTime();
  const text = [
    'Current session: 16% used · 2h 56m of 5h · resets Dec 19, 2:30pm (Europe/Zurich)',
    'Current week (all models): 74% used · day 3 of 7 · resets Dec 24, 1am (Europe/Zurich)',
    'Current week (Fable): 13% used · resets Dec 24, 1am (Europe/Zurich)',
  ].join('\n');
  const u = parseUsageText(text, now);
  assert.deepEqual(
    Object.entries(u.unifiedWindows).map(([name, w]) => [name, w.utilization]),
    [
      ['session', 0.16],
      ['week (all models)', 0.74],
      ['week (Fable)', 0.13],
    ],
  );
  assert.equal(u.unifiedWindows.session.resetsAt * 1000, new Date(2026, 11, 19, 14, 30).getTime());
});

void test('parseUsageText puts a December reset read in January in the next year', () => {
  const now = new Date(2027, 0, 2).getTime();
  const u = parseUsageText('Current week: 50% used · resets Jan 5, 2pm (X)', now);
  assert.equal(u.unifiedWindows.week.resetsAt * 1000, new Date(2027, 0, 5, 14, 0).getTime());
  assert.equal(parseUsageText('no usage here', now), null);
});

void test('usageLine lists each window', () => {
  assert.match(usageLine(info(0.98, 0.23)), /^five_hour 98% \(resets .+\), seven_day 23% \(resets .+\)$/u);
  assert.equal(usageLine(null), 'no usage data');
});

void test('a window about one model counts only when that model is in use', () => {
  assert.deepEqual(['five_hour', 'seven_day', 'week (all models)', 'week (Fable)', 'seven_day_opus'].map(windowModel), [
    null,
    null,
    null,
    'fable',
    'opus',
  ]);
  assert.equal(windowCounts('week (Fable)', ['claude-opus-5', 'sonnet']), false);
  assert.equal(windowCounts('week (Fable)', ['claude-fable-5']), true);
  assert.equal(windowCounts('week (Fable)', null), true);
  const full = info(0.5, 0.2);
  full.unifiedWindows['week (Fable)'] = { utilization: 1, resetsAt: sec(NOW + 86_400e3) };
  assert.equal(overLimit(full, 95, NOW, ['opus', 'sonnet']), null);
  assert.equal(overLimit(full, 95, NOW, ['fable']).window, 'week (Fable)');
});
