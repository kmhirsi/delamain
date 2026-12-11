// The Provider usage panel of the status bar: the plan windows of each Provider and what a percent costs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planUsageModel } from './webui-usage.mjs';
import { usagePanel, windowLabel } from '../v2/shell/usage-panel-model.mjs';
import { trayNotices } from '../v2/shell/inbox-tray.mjs';

const NOW = new Date('2026-12-08T11:30:00');
const at = (hours) => new Date(NOW.getTime() + hours * 3600e3).toISOString();
const record = (hours, costUsd, provider = 'claude') => ({ t: at(hours), key: 'p1', costUsd, provider });

const checks = [
  {
    id: 'plan-usage',
    provider: 'claude',
    windows: [
      { name: 'five_hour', used: 0.62, resetsAt: at(1 + 40 / 60) },
      { name: 'seven_day', used: 0.3, resetsAt: at(72) },
    ],
  },
];

void test('a plan window holds what the swarm spent since it started, and where the swarm pauses', () => {
  // The 5-hour window started 3 h 20 ago: the record of 4 h ago is out of it.
  const records = [record(-4, 5), record(-3, 6.2), record(-1, 6.2), record(-30, 100)];
  const [claude] = planUsageModel(records, checks, { now: NOW, autoPause: { atPercent: 90 } });
  assert.equal(claude.provider, 'claude');
  const [short, week] = claude.windows;
  assert.equal(short.spendUsd.toFixed(2), '12.40');
  assert.equal(short.pauseAt, 90);
  assert.equal(week.pauseAt, 100);
  assert.equal(claude.weekUsd.toFixed(2), '117.40');
});

void test('without a check, a Provider takes the newest plan reading of its runs; without autoPause it stops at 100', () => {
  const limit = { utilization: 0.18, resetsAt: at(2) };
  const records = [{ ...record(-1, 1, 'antigravity'), rateLimit: limit }];
  const [agy] = planUsageModel(records, [], { now: NOW, autoPause: false });
  assert.deepEqual(
    agy.windows.map((w) => [w.name, w.used, w.pauseAt]),
    [['five_hour', 0.18, 100]],
  );
});

void test('window labels read as words', () => {
  assert.equal(windowLabel('five_hour'), '5-hour window');
  assert.equal(windowLabel('session'), '5-hour window');
  assert.equal(windowLabel('seven_day'), 'Week');
  assert.equal(windowLabel('week (all models)'), 'Week');
  assert.equal(windowLabel('seven_day_opus'), 'Opus, week');
  assert.equal(windowLabel('week (Opus)'), 'Opus, week');
});

const model = {
  defaultProvider: 'claude',
  backupProvider: 'antigravity',
  providers: [
    { id: 'claude', displayName: 'Claude Code' },
    { id: 'antigravity', displayName: 'Antigravity' },
  ],
  status: { providers: [{ provider: 'claude', spendPerHour: 2.65 }] },
  planUsage: [
    {
      provider: 'claude',
      weekUsd: 209.1,
      windows: [{ name: 'five_hour', used: 0.62, resetsAt: at(1 + 40 / 60), pauseAt: 90, spendUsd: 13.02 }],
    },
    { provider: 'antigravity', weekUsd: 0, windows: [{ name: 'five_hour', used: 0.18, resetsAt: null, pauseAt: 90 }] },
  ],
};

void test('the panel shows the default Provider first: its tabs, a percent price and when the swarm pauses', () => {
  const panel = usagePanel(model, null, NOW.getTime());
  assert.equal(panel.provider, 'claude');
  assert.deepEqual(
    panel.tabs.map((t) => [t.id, t.isDefault, t.percent]),
    [
      ['claude', true, 62],
      ['antigravity', false, 18],
    ],
  );
  const [w] = panel.windows;
  assert.equal(w.label, '5-hour window');
  assert.equal(w.resets, 'resets 13:10 · in 1 h 40');
  assert.equal(w.price, '1% ≈ $0.21 · window ≈ $21');
  // 28 points at $0.21 a point is $5.88: at $2.65/h, 2 h 13 from 11:30.
  assert.deepEqual(w.stop, { text: 'At $2.65/h the swarm pauses at 90%', at: 'not before the reset' });
  assert.equal(panel.week, '$209.10');
  assert.equal(panel.backup, 'Antigravity');
  assert.equal(panel.badge, 0.62);
});

void test('the pause time shows when the window fills before it resets', () => {
  const fast = structuredClone(model);
  fast.status.providers[0].spendPerHour = 6;
  const [w] = usagePanel(fast, 'claude', NOW.getTime()).windows;
  // $5.88 at $6/h: 58.8 min, so 12:28.
  assert.deepEqual(w.stop, { text: 'At $6.00/h the swarm pauses at 90%', at: 'about 12:28' });
});

void test('a tab of another Provider shows its own windows, with no price when the swarm spent nothing', () => {
  const panel = usagePanel(model, 'antigravity', NOW.getTime());
  assert.equal(panel.provider, 'antigravity');
  assert.equal(panel.windows[0].price, '');
  assert.equal(panel.windows[0].stop, null);
  assert.equal(panel.badge, 0.62);
});

void test('the tray lists the features merged in the last day and the optimizers at work, minus what was read', () => {
  const now = NOW.getTime();
  const tray = {
    shipped: [
      { n: 189, title: 'Login', total: 2, rounds: 11, costUsd: 8.2, closedAt: at(-2) },
      { n: 150, title: 'Old', total: 1, rounds: 1, costUsd: 1, closedAt: at(-30) },
    ],
    hive: { optimizers: [{ key: 'p201', ticket: 200, trigger: 'rounds', reason: 'Ran 5 rounds', since: at(-1) }] },
  };
  const notices = trayNotices(tray, { now });
  assert.deepEqual(
    notices.map((n) => [n.title, n.sub, n.href]),
    [
      ['Optimizer is looking at #200', 'Ran 5 rounds · No action needed', '#feature/201'],
      ['#189 merged', 'Login · 2 tickets · 11 rounds · $8.20', '#feature/189'],
    ],
  );
  assert.deepEqual(
    trayNotices(tray, { now, readAt: Date.parse(at(-1.5)) }).map((n) => n.id),
    ['optimizer-p201-200'],
  );
});
