import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP_ASKS, SETUP_LATER_KEY, drawSetupNote, setupNote } from './setup-note.mjs';

function storage() {
  const kept = new Map();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
}

const PROMPT = 'Finish the Delamain setup of this repo.';
const model = (left, root = 'C:/repos/rustdesk') => ({
  health: { done: 21 - left, total: 21, left, blocking: 0, setup: left > 0 ? PROMPT : null },
  webui: { root },
});

void test('the note shows on every view but Health, and only while rows are left', () => {
  const kept = storage();
  assert.deepEqual(setupNote(model(3), 'map', kept), { root: 'C:/repos/rustdesk', left: 3, prompt: PROMPT });
  assert.equal(setupNote(model(3), 'health', kept), null);
  assert.equal(setupNote(model(0), 'map', kept), null);
  assert.equal(setupNote({ webui: {} }, 'map', kept), null);
});

void test('the button drafts the setup prompt in a new chat, and says the agent asks first', () => {
  const strip = document.createElement('div');
  const drafts = [];
  drawSetupNote(strip, model(1), 'execution', { draft: (text) => drafts.push(text), storage: storage() });
  assert.equal(strip.hidden, false);
  assert.match(strip.textContent, /1 thing left to set up/u);
  assert.ok(strip.textContent.includes(SETUP_ASKS));
  const button = [...strip.querySelectorAll('button')].find((one) =>
    one.textContent.includes('Let Delamain set it up'),
  );
  assert.ok(button.querySelector('img.dm'), 'the button carries the Delamain mark');
  button.fire('click');
  assert.deepEqual(drafts, [PROMPT]);
});

void test('Later hides the note for that repo until the count grows', () => {
  const kept = storage();
  const strip = document.createElement('div');
  let redrawn = 0;
  drawSetupNote(strip, model(3), 'map', { storage: kept, changed: () => redrawn++ });
  [...strip.querySelectorAll('button')].find((one) => one.textContent === 'Later').fire('click');
  assert.equal(redrawn, 1);
  assert.deepEqual(JSON.parse(kept.kept.get(SETUP_LATER_KEY)), { 'C:/repos/rustdesk': 3 });
  drawSetupNote(strip, model(3), 'map', { storage: kept });
  assert.equal(strip.hidden, true);
  assert.equal(setupNote(model(2), 'map', kept), null);
  assert.equal(setupNote(model(3, 'C:/repos/other'), 'map', kept)?.left, 3);
  assert.equal(setupNote(model(4), 'map', kept)?.left, 4);
});

void test('a broken or missing store still shows the note', () => {
  const broken = {
    getItem: () => '{',
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.equal(setupNote(model(2), 'map', broken)?.left, 2);
  assert.equal(setupNote(model(2), 'map', null)?.left, 2);
});

void test('a shared repo with no mode yet leads to the choice, until Later', () => {
  const kept = storage();
  const shared = { health: { left: 3, setup: PROMPT }, webui: { root: 'C:/repos/shared', choose: true } };
  assert.deepEqual(setupNote(shared, 'map', kept), { root: 'C:/repos/shared', choose: true });
  assert.equal(setupNote(shared, 'health', kept), null);
  const strip = document.createElement('div');
  drawSetupNote(strip, shared, 'map', { storage: kept });
  assert.equal(strip.querySelector('a').getAttribute('href'), '#health/private');
  assert.equal([...strip.querySelectorAll('button')].length, 1);
  strip.querySelector('button').fire('click');
  assert.equal(setupNote(shared, 'map', kept), null);
});

void test('in private mode the banner offers only your private files', () => {
  const strip = document.createElement('div');
  const shared = { webui: { root: 'C:/p', private: { sharedRepo: 'acme/payments' } }, health: { left: 2, setup: 'x' } };
  drawSetupNote(strip, shared, 'inbox', { storage: null });
  assert.match(strip.textContent, /Nothing is added to acme\/payments\./u);
  assert.doesNotMatch(strip.textContent, /install/u);
});
