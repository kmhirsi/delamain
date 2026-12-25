import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './registry.mjs';
import { HEALTH_COMMAND, setupPrompt } from './setup-prompt.mjs';

const row = (id, status, more = {}) => ({ id, title: `Row ${id}`, detail: `${id} detail`, status, ...more });

void test('the setup prompt lists every counted row that does not pass, with its fix', () => {
  const health = summarize([
    row('a', 'pass'),
    row('b', 'warn', { fix: { command: 'npm run prepare' } }),
    row('c', 'fail', { fix: { prompt: 'Use /setup-coding-standards to set up the gates.' } }),
    row('d', 'fail', { optional: true }),
    row('e', 'warn', { extra: true }),
    row('f', 'skip'),
    row('g', 'warn', { fix: { open: ['docs/MAP.md'] }, provider: 'claude' }),
    row('h', 'fail', { fix: { command: 'gh auth login --with-token <token>' } }),
  ]);
  const lines = health.setup.split('\n');
  assert.ok(lines.includes('Health lists 4 things left to set up:'));
  assert.ok(lines.includes('- Row b: b detail. Fix: run `npm run prepare`'));
  assert.ok(lines.includes('- Row c: c detail. Fix: Use /setup-coding-standards to set up the gates.'));
  assert.ok(lines.includes('- Row g (claude): g detail. Fix: see `docs/MAP.md`'));
  assert.ok(
    lines.includes('- Row h: h detail. Fix: run `gh auth login --with-token <token>`, with each <value> replaced'),
  );
  for (const gone of ['Row a', 'Row d', 'Row e', 'Row f']) {
    assert.equal(health.setup.includes(gone), false, `${gone} is not in the prompt`);
  }
});

void test('the setup prompt tells the agent to work for real, and to ask before any outward action', () => {
  const text = setupPrompt([row('a', 'warn')]);
  assert.match(text, /^Finish the Delamain setup of this repo/u);
  assert.match(text, /Health lists 1 thing left to set up:/u);
  assert.match(text, /Do not assume Node/u);
  assert.match(text, /say what you install and why/u);
  assert.match(text, /never weaken a gate/u);
  assert.match(text, /Never write a stub, a placeholder or a fake command/u);
  assert.ok(text.includes(`Run \`${HEALTH_COMMAND}\``));
  assert.match(text, /End with a list: what you changed, what you installed/u);
  assert.match(text, /Ask me before any outward action: no push, no pull request/u);
});

void test('a repo with nothing left has no setup prompt', () => {
  assert.equal(summarize([row('a', 'pass'), row('b', 'fail', { optional: true })]).setup, null);
});
