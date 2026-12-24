import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonOf, fakeFetch, find, settle } from '../agents/agent-test-dom.mjs';

const { askedNow, crowdText, refusalOf, settingsRows, valueOf } = await import('./settings.mjs');

const runOf = (more = {}) => ({
  live: true,
  slots: { now: 2, max: 4 },
  tests: { cpus: 8, gates: { now: 1, max: 3 }, files: { now: null, max: 32 } },
  ...more,
});
const nothing = () => {};

function rowsOf(run) {
  const box = document.createElement('details');
  const model = { webui: { selected: run ? 'p7' : null }, run };
  box.append(...settingsRows({ feature: { n: 7, base: 'main' }, run, model }, { post: nothing, again: nothing }));
  return box;
}

const labelled = (el, label) => find(el, (c) => c.getAttribute('aria-label') === label);

test('without a run the menu keeps the way to the orchestrator and the base branch', () => {
  assert.match(rowsOf(null).textContent, /^OrchestratorOpen.*Lands onmain$/u);
});

test('Open tells the shell to open the window of the orchestrator of this feature', () => {
  const told = [];
  globalThis.dispatchEvent = (event) => told.push([event.type, event.detail]);
  buttonOf(rowsOf(null), 'Open').fire('click');

  assert.deepEqual(told, [['orch-window', 7]]);
});

test('one more sends the new number, shows it at once and keeps it until the run has it', async () => {
  const calls = fakeFetch({ 'POST /action': () => ({ ok: true }) });
  const quiet = askedNow();
  labelled(rowsOf(runOf()), 'Agents at once: one more').fire('click');

  assert.equal(valueOf('slots', runOf()), 3);
  assert.notEqual(askedNow(), quiet);
  await settle();
  assert.deepEqual(calls, [{ key: 'POST /action', body: { key: 'p7', action: 'slots', args: { k: 3 } } }]);
  assert.equal(valueOf('slots', runOf()), 3);
  assert.equal(valueOf('slots', runOf({ slots: { now: 3, max: 4 } })), 3);
  assert.equal(askedNow(), quiet);
});

test('a change that is refused goes back and says why, for a while', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  fakeFetch({ 'POST /action': () => ({ status: 409, body: { error: 'The run is over.' } }) });
  labelled(rowsOf(runOf()), 'Gates at once: one more').fire('click');
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(valueOf('gates', runOf()), 1);
  assert.equal(rowsOf(runOf()).querySelector('.ex-refused').textContent, 'Not changed: The run is over.');
  t.mock.timers.tick(8000);
  assert.equal(rowsOf(runOf()).querySelector('.ex-refused'), null);
});

test('a refusal is short, and a change that is still applied asks for patience', () => {
  assert.match(refusalOf('step 2 still runs'), /still being applied/u);
  assert.equal(refusalOf('x'.repeat(300)).length, 'Not changed: '.length + 110);
});

const stepOff = (el, end) => labelled(el, `Agents at once: ${end}`).disabled;

test('the steps stop at one and at the most', () => {
  const at = (now) => rowsOf(runOf({ slots: { now, max: 4 } }));

  assert.deepEqual([stepOff(at(1), 'one less'), stepOff(at(1), 'one more')], [true, false]);
  assert.deepEqual([stepOff(at(4), 'one less'), stepOff(at(4), 'one more')], [false, true]);
  assert.equal(stepOff(rowsOf(runOf({ live: false })), 'one more'), true);
});

test('files at the default read auto with the number, and more than the machine runs is said', () => {
  const crowded = runOf({ tests: { cpus: 8, gates: { now: 2, max: 3 }, files: { now: 12, max: 32 } } });

  assert.match(rowsOf(runOf()).textContent, /auto \(16\)/u);
  assert.equal(crowdText(runOf()), null);
  assert.equal(crowdText(crowded), '2 gates of 12 files are more than the 16 this machine runs well');
  assert.match(rowsOf(crowded).textContent, /are more than the 16/u);
});
