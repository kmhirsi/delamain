import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planUsageModel } from './webui-usage.mjs';
import { usagePanel, windowLabel } from '../v2/shell/usage-panel-model.mjs';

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
  const records = [record(-4, 5), record(-3, 6.2), record(-1, 6.2), record(-30, 100)];
  const [claude] = planUsageModel(records, checks, { now: NOW, cfg: { swarm: { autoPause: { atPercent: 90 } } } });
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
  const [agy] = planUsageModel(records, [], { now: NOW, cfg: { swarm: { autoPause: false } } });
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
  assert.equal(windowLabel('seven_day_opus'), 'Tier 3, week');
  assert.equal(windowLabel('week (Opus)'), 'Tier 3, week');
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
  assert.deepEqual(w.stop, { text: 'At $2.65/h the swarm pauses at 90%', at: 'not before the reset' });
  assert.equal(panel.week, '$209.10');
  assert.equal(panel.backup, 'Antigravity');
  assert.equal(panel.badge, 0.62);
});

void test('the pause time shows when the window fills before it resets', () => {
  const fast = structuredClone(model);
  fast.status.providers[0].spendPerHour = 6;
  const [w] = usagePanel(fast, 'claude', NOW.getTime()).windows;
  assert.deepEqual(w.stop, { text: 'At $6.00/h the swarm pauses at 90%', at: 'about 12:28' });
});

void test('a tab of another Provider shows its own windows, with no price when the swarm spent nothing', () => {
  const panel = usagePanel(model, 'antigravity', NOW.getTime());
  assert.equal(panel.provider, 'antigravity');
  assert.equal(panel.windows[0].price, '');
  assert.equal(panel.windows[0].stop, null);
  assert.equal(panel.badge, 0.62);
});

const fable = { name: 'week (Fable)', used: 1, resetsAt: at(48) };
const withFable = [{ ...checks[0], windows: [...checks[0].windows, fable] }];
const countsWith = (swarm) =>
  planUsageModel([], withFable, { now: NOW, cfg: { swarm } })[0].windows.map((w) => [w.name, w.counts]);

void test('a week of one model counts only when a role of the repo runs on that model', () => {
  assert.deepEqual(countsWith({}), [
    ['five_hour', true],
    ['seven_day', true],
    ['week (Fable)', false],
  ]);
  assert.equal(countsWith({ roleModels: { reviewer: 'claude-fable-5' } }).at(-1)[1], true);
});

void test('the bar leaves out the week of a model nobody uses, keeps it in the list, and counts it for an open chat', () => {
  const planUsage = planUsageModel([], withFable, { now: NOW, cfg: {} });
  const own = { ...model, planUsage };
  const idle = usagePanel(own, 'claude', NOW.getTime());
  assert.equal(idle.badge, 0.62);
  assert.equal(idle.tabs[0].percent, 62);
  const row = idle.windows.at(-1);
  assert.deepEqual([row.percent, row.tone], [100, 'blue']);
  assert.match(row.stop.text, /does not count/u);
  const chatting = usagePanel(own, 'claude', NOW.getTime(), 'claude-fable-5');
  assert.equal(chatting.badge, 1);
  assert.equal(chatting.windows.at(-1).tone, 'red');
});
