import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { modelsListed } from './models-listed.mjs';

const FIX = 'set swarm.providers.claude.modelMap.tier1 in docs/agents/board.json';

const noExec = () => {
  throw new Error('the check must not run a command');
};

function rootOf(t, cfg = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'models-listed-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg));
  return root;
}

function outcomeOf(checks, root, id) {
  const outcomes = checks.map((check) => check.run(root, { exec: noExec, provider: id }));
  const outcome = outcomes.find((o) => o.provider === id);
  assert.ok(outcome, `a check for Provider ${id}`);
  return outcome;
}

const listFor = (id, models) => (adapter) => (adapter.id === id ? models : null);

test('a mapped ID missing from the list warns and names its tier and ID', (t) => {
  const cfg = { swarm: {} };
  const root = rootOf(t, cfg);
  const checks = modelsListed(root, cfg, {
    models: listFor('claude', [
      { id: 'sonnet', name: 'Sonnet' },
      { id: 'opus', name: 'Opus' },
    ]),
  });
  const outcome = outcomeOf(checks, root, 'claude');
  assert.equal(outcome.status, 'warn');
  assert.match(outcome.detail, /tier1 \(haiku\)/u);
  assert.ok(outcome.detail.includes(FIX), `detail names the fix: ${outcome.detail}`);
});

test('a missing override ID names the overridden tier and the ID it maps to', (t) => {
  const cfg = {
    swarm: {
      provider: 'antigravity',
      providers: { antigravity: { modelMap: { tier2: 'gemini-9-neon' } } },
    },
  };
  const root = rootOf(t, cfg);
  const models = listFor('antigravity', [
    { id: 'gemini-4-hydrogen', name: 'Hydrogen' },
    { id: 'gemini-4-carbon', name: 'Carbon' },
  ]);
  const outcome = outcomeOf(modelsListed(root, cfg, { models }), root, 'antigravity');
  assert.equal(outcome.status, 'warn');
  assert.match(outcome.detail, /tier2/u);
  assert.match(outcome.detail, /gemini-9-neon/u);
  assert.ok(
    outcome.detail.includes('set swarm.providers.antigravity.modelMap.tier2 in docs/agents/board.json'),
    `detail names the fix: ${outcome.detail}`,
  );
});

test('an Antigravity list of effort forms holds the mapped base IDs', (t) => {
  const cfg = { swarm: { provider: 'antigravity' } };
  const root = rootOf(t, cfg);
  const models = listFor('antigravity', [
    { id: 'gemini-4-hydrogen-low', name: 'Hydrogen (Low)' },
    { id: 'gemini-4-neon-xhigh', name: 'Neon (XHigh)' },
    { id: 'gemini-4-carbon-high', name: 'Carbon (High)' },
  ]);
  const outcome = outcomeOf(modelsListed(root, cfg, { models }), root, 'antigravity');
  assert.equal(outcome.status, 'pass', outcome.detail);
});

test('a Provider with no list skips', (t) => {
  const cfg = { swarm: {} };
  const root = rootOf(t, cfg);
  const checks = modelsListed(root, cfg, { models: () => null });
  const outcome = outcomeOf(checks, root, 'claude');
  assert.equal(outcome.status, 'skip');
});

test('every mapped ID listed passes', (t) => {
  const cfg = { swarm: {} };
  const root = rootOf(t, cfg);
  const checks = modelsListed(root, cfg, {
    models: listFor('claude', [
      { id: 'haiku', name: 'Haiku' },
      { id: 'sonnet', name: 'Sonnet' },
      { id: 'opus', name: 'Opus' },
    ]),
  });
  const outcome = outcomeOf(checks, root, 'claude');
  assert.equal(outcome.status, 'pass');
});

test('the list comes from the given function, so the check never waits on the CLI', (t) => {
  const cfg = { swarm: {} };
  const root = rootOf(t, cfg);
  let asked = 0;
  const checks = modelsListed(root, cfg, {
    models: (adapter) => {
      asked += 1;
      return adapter.id === 'claude' ? [{ id: 'haiku' }, { id: 'sonnet' }, { id: 'opus' }] : null;
    },
  });
  assert.equal(outcomeOf(checks, root, 'claude').status, 'pass');
  assert.ok(asked >= 1, 'the list is read from the given function');
});
