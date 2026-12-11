import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { featuresAndInbox } from '../inbox/webui-inbox.mjs';
import { barsModel } from '../model/webui-hive.mjs';
import { snapshot } from '../model/webui-model.mjs';

const NOW = new Date('2026-05-01T12:00:00Z');
const decision = {
  id: 'ask-fake-1',
  source: 'ask',
  key: 'fake',
  ticket: null,
  text: 'Which way?\nmore',
  options: [{ label: 'A', action: { run: [['x']] } }],
  since: '2026-05-01T11:00:00Z',
};

const withRoot = (fn) => {
  const root = mkdtempSync(path.join(tmpdir(), 'dec-once-'));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test('featuresAndInbox shows the decisions it is given', () => {
  withRoot((root) => {
    const out = featuresAndInbox({
      root,
      runs: [],
      boards: [],
      now: NOW,
      closed: new Set(),
      decisions: [decision],
      orchestrators: [],
      pidAlive: () => false,
    });
    assert.ok(out.inbox.some((i) => i.id === 'ask-fake-1' && i.reason === 'Which way?'));
  });
});

test('featuresAndInbox with no decisions has no decision items', () => {
  withRoot((root) => {
    const out = featuresAndInbox({
      root,
      runs: [],
      boards: [],
      now: NOW,
      closed: new Set(),
      decisions: [],
      orchestrators: [],
      pidAlive: () => false,
    });
    assert.equal(
      out.inbox.some((i) => i.id === 'ask-fake-1'),
      false,
    );
  });
});

test('barsModel lead is amber when decisions are passed, grey when none', () => {
  withRoot((root) => {
    const base = { dir: root, runs: [], lists: [], closed: new Set(), now: NOW, orchestrators: [], optimizers: [] };
    assert.equal(barsModel({ ...base, decisions: [decision] }).status.lead, 'amber');
    assert.equal(barsModel({ ...base, decisions: [] }).status.lead, 'grey');
  });
});

test('snapshot returns a decisions array', () => {
  withRoot((root) => {
    const view = snapshot(root, NOW, { pidAlive: () => false, worktrees: [], board: { items: [] } });
    assert.ok(Array.isArray(view.decisions));
    assert.equal(view.decisions.length, 0);
  });
});
