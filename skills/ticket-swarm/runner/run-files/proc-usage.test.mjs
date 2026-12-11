// probeUsage: reads the output of a Provider's usage command with the parser it is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antigravityProvider } from '../../providers/antigravity.mjs';
import { overLimit } from '../../agent-streams/usage/usage.mjs';
import { probeUsage } from './proc.mjs';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const SOON = '2026-12-04T15:00:00Z';

/** The arguments that make Node print `text`, in place of a provider CLI. */
const prints = (text) => ['-e', `process.stdout.write(${JSON.stringify(text)})`];

void test('probeUsage reads the output with the parser it is given', async () => {
  const text = `${['Gemini Models', 'Five Hour Limit Remaining', '3%', SOON].join('\t')}\n`;
  const info = await probeUsage(process.execPath, prints(text), antigravityProvider.parseUsage);
  assert.equal(overLimit(info, 95, NOW)?.percent, 97);
});

void test('probeUsage reads the Claude /usage output when it is given no parser', async () => {
  const text = JSON.stringify({ result: 'Current week: 50% used · resets Jan 5, 2pm (X)' });
  const info = await probeUsage(process.execPath, prints(text));
  assert.equal(info?.unifiedWindows.week.utilization, 0.5);
});
