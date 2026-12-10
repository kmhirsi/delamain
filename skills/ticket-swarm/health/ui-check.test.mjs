// The UI check readiness (SPEC 5.13): `swarm.shot` has every placeholder, and the `ui-check` row says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PLACEHOLDERS, shotPlaceholders, uiCheckRow } from './ui-check.mjs';

const ALL = ['{out}', '{view}', '{width}', '{theme}', '{fixture}', '{probe}'];
const FULL =
  'node shot.mjs --out {out} --view {view} --width {width} --theme {theme} --fixture {fixture} --probe {probe}';

/** A temp repo whose docs/agents/board.json is `config` (null for no file). */
function repo(config) {
  const root = mkdtempSync(path.join(tmpdir(), 'ui-check-'));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  if (config !== null) {
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  }
  return root;
}

test('PLACEHOLDERS are the six placeholders of the UI check, in order', () => {
  assert.deepEqual([...PLACEHOLDERS], ALL);
});

test('a command with all six placeholders: ready, nothing missing', () => {
  assert.deepEqual(shotPlaceholders(FULL), { ready: true, missing: [] });
});

test('a command that lacks some: not ready, names each missing one in order', () => {
  const shot = 'node shot.mjs --out {out} --view {view} --probe {probe}';
  assert.deepEqual(shotPlaceholders(shot), {
    ready: false,
    missing: ['{width}', '{theme}', '{fixture}'],
  });
});

test('a command with only {out}: names the other five, in order', () => {
  const result = shotPlaceholders('node shot.mjs --out {out}');
  assert.equal(result.ready, false);
  assert.deepEqual(result.missing, ALL.slice(1));
});

test('a missing command: not ready, all six missing', () => {
  assert.deepEqual(shotPlaceholders(undefined), { ready: false, missing: ALL });
});

test('an empty command: not ready, all six missing', () => {
  assert.deepEqual(shotPlaceholders(''), { ready: false, missing: ALL });
});

test('uiCheckRow: pass when swarm.shot has all six placeholders', (t) => {
  const root = repo({ swarm: { shot: FULL } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = uiCheckRow(root);
  assert.equal(row.status, 'pass', JSON.stringify(row));
});

test('uiCheckRow: warn that names the missing placeholders when some are absent', (t) => {
  const root = repo({ swarm: { shot: 'node shot.mjs --out {out} --view {view}' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = uiCheckRow(root);
  assert.equal(row.status, 'warn', JSON.stringify(row));
  for (const name of ['{width}', '{theme}', '{fixture}', '{probe}']) {
    assert.ok(row.detail.includes(name), `detail names ${name}: ${row.detail}`);
  }
  assert.ok(!row.detail.includes('{out}'), `detail does not name {out}: ${row.detail}`);
  assert.equal(row.fix?.open, 'docs/agents/board.json', JSON.stringify(row));
});

test('uiCheckRow: warn with all six named when there is no swarm.shot', (t) => {
  const root = repo({ swarm: {} });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = uiCheckRow(root);
  assert.equal(row.status, 'warn', JSON.stringify(row));
  for (const name of ALL) {
    assert.ok(row.detail.includes(name), `detail names ${name}: ${row.detail}`);
  }
  assert.equal(row.fix?.open, 'docs/agents/board.json', JSON.stringify(row));
});

test('uiCheckRow: warn with all six named when there is no board.json', (t) => {
  const root = repo(null);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = uiCheckRow(root);
  assert.equal(row.status, 'warn', JSON.stringify(row));
  for (const name of ALL) {
    assert.ok(row.detail.includes(name), `detail names ${name}: ${row.detail}`);
  }
});
