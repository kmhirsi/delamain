import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonOf, fakeFetch, find } from '../agents/agent-test-dom.mjs';

const { settingsRows } = await import('./settings.mjs');

const testsOf = (more = {}) => ({
  tests: { cpus: 8, gates: { now: 1, max: 16 }, files: { now: null, max: 16 }, ...more },
});
const nothing = () => {};

function rowsOf(limits) {
  const box = document.createElement('details');
  const context = { feature: { n: 7, base: 'main' }, run: null, model: { webui: { selected: null }, limits } };
  box.append(...settingsRows(context, { post: nothing, again: nothing }));
  return box;
}

const labelled = (el, label) => find(el, (c) => c.getAttribute('aria-label') === label);

test('without limits the menu keeps the way to the orchestrator and the base branch', () => {
  assert.match(rowsOf(undefined).textContent, /^OrchestratorOpen.*Lands onmain$/u);
});

test('Open tells the shell to open the window of the orchestrator of this feature', () => {
  const told = [];
  globalThis.dispatchEvent = (event) => told.push([event.type, event.detail]);
  buttonOf(rowsOf(undefined), 'Open').fire('click');

  assert.deepEqual(told, [['orch-window', 7]]);
});

test('files at the default read auto with the number, and more than the PC runs is said', () => {
  const crowded = testsOf({ gates: { now: 2, max: 16 }, files: { now: 12, max: 16 } });

  assert.match(rowsOf(testsOf()).textContent, /^Test files per test runauto−auto \(16\)\+/u);
  assert.match(rowsOf(crowded).textContent, /2 test runs of 12 files are more than the 16 this PC runs well/u);
});

test('one less file is asked of the repo and not of the run', () => {
  const calls = fakeFetch({ 'POST /action': () => ({ ok: true }) });
  labelled(rowsOf(testsOf()), 'Test files per test run: one less').fire('click');

  assert.deepEqual(calls, [{ key: 'POST /action', body: { key: null, action: 'testSlots', args: { files: 15 } } }]);
});
