import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { heldOnce } from '../../fixtures/held-once.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { saveMockup } from './webui-mockups.mjs';
import { setPlanner } from './webui-plan.mjs';

function planHome(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-save-'));
  t.after(() => removeLater(home));
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'plan-0001.json');
  writeFileSync(file, JSON.stringify({ id: 'plan-0001', state: 'done', provider: 'claude', decisions: [] }));
  return { home, file };
}

test('a plan is saved although another program holds its file for a moment', (t) => {
  const { home, file } = planHome(t);
  const refused = heldOnce(t);
  const saved = setPlanner({ home, id: 'plan-0001', model: 'opus' });
  assert.equal(refused(), 1);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).updatedAt, saved.updatedAt);
});

test('a drawing is saved although another program holds its file for a moment', async (t) => {
  const { home } = planHome(t);
  const refused = heldOnce(t);
  const html = '<!doctype html><html><body><h1>Notes</h1></body></html>';
  const made = await saveMockup({ home, id: 'plan-0001', screen: 'notes', html, render: () => Promise.resolve() });
  assert.equal(refused(), 1);
  assert.equal(readFileSync(made.html, 'utf8'), html);
});
