import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP_ACTS, SETUP_LATER_KEY, drawSetupNote, laterSetup, setupNote } from './setup-note.mjs';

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
const ROOT = 'C:/repos/rustdesk';
const row = (id, more = {}) => ({ id, status: 'warn', ...more });
const model = (ids, { root = ROOT, blocking = 0 } = {}) => ({
  health: {
    total: 21,
    left: ids.length,
    blocking,
    checks: [...ids.map((id) => row(id)), row('fine', { status: 'ok' }), row('extra', { extra: true })],
    setup: ids.length > 0 ? PROMPT : null,
  },
  webui: { root },
});
const press = (strip, text) =>
  [...strip.querySelectorAll('button')].find((one) => one.textContent.includes(text)).fire('click');

void test('with nothing blocked the note is one quiet line, and never on a plan or a feature', () => {
  const kept = storage();
  assert.deepEqual(setupNote(model(['a', 'b']), 'map', kept), {
    root: ROOT,
    left: 2,
    blocking: 0,
    checks: ['a', 'b'],
    prompt: PROMPT,
  });
  for (const view of ['health', 'plan', 'feature']) {
    assert.equal(setupNote(model(['a', 'b']), view, kept), null, view);
  }
  assert.equal(setupNote(model([]), 'map', kept), null);
  assert.equal(setupNote({ webui: {} }, 'map', kept), null);
  const strip = document.createElement('div');
  drawSetupNote(strip, model(['a', 'b']), 'map', { storage: kept });
  assert.equal(strip.dataset.kind, 'strip');
  assert.match(strip.textContent, /2 things left to set up\s*Nothing is blocked/u);
  assert.equal(strip.querySelector('p'), null);
});

void test('a blocking check is a loud banner on every view but Health, with no Later', () => {
  const kept = storage();
  const blocked = model(['a', 'b'], { blocking: 1 });
  kept.setItem(SETUP_LATER_KEY, JSON.stringify({ [ROOT]: ['a', 'b'] }));
  for (const view of ['map', 'plan', 'feature']) {
    const strip = document.createElement('div');
    drawSetupNote(strip, blocked, view, { storage: kept });
    assert.deepEqual([strip.hidden, strip.dataset.kind, strip.dataset.tone], [false, 'loud', 'red'], view);
    assert.match(strip.textContent, /1 of them blocks Start/u);
    assert.ok(strip.textContent.includes(SETUP_ACTS));
    assert.doesNotMatch(strip.textContent, /Later/u);
  }
  assert.equal(setupNote(blocked, 'health', kept), null);
});

void test('the button drafts the setup prompt in a new chat that acts alone, and says so', () => {
  const strip = document.createElement('div');
  const drafts = [];
  drawSetupNote(strip, model(['a']), 'execution', { draft: (...sent) => drafts.push(sent), storage: storage() });
  assert.equal(strip.hidden, false);
  assert.match(strip.textContent, /1 thing left to set up/u);
  assert.equal(strip.querySelector('span').getAttribute('title'), SETUP_ACTS);
  assert.ok(strip.querySelector('button').querySelector('img.dm'), 'the button carries the Delamain mark');
  press(strip, 'Let Delamain set it up');
  assert.deepEqual(drafts, [[PROMPT, { mode: 'auto' }]]);
});

void test('Later hides the note for that repo until a check fails that did not fail then', () => {
  const kept = storage();
  const strip = document.createElement('div');
  let redrawn = 0;
  drawSetupNote(strip, model(['a', 'b']), 'map', { storage: kept, changed: () => redrawn++ });
  press(strip, 'Later');
  assert.equal(redrawn, 1);
  assert.deepEqual(JSON.parse(kept.kept.get(SETUP_LATER_KEY)), { [ROOT]: ['a', 'b'] });
  drawSetupNote(strip, model(['a', 'b']), 'map', { storage: kept });
  assert.equal(strip.hidden, true);
  assert.equal(setupNote(model(['b']), 'map', kept), null);
  assert.equal(setupNote(model(['a', 'b'], { root: 'C:/repos/other' }), 'map', kept)?.left, 2);
  assert.equal(setupNote(model(['a', 'c']), 'map', kept)?.left, 2, 'as many rows, but one is new');
});

void test('a broken or missing store still shows the note', () => {
  const broken = {
    getItem: () => '{',
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.equal(setupNote(model(['a', 'b']), 'map', broken)?.left, 2);
  assert.equal(setupNote(model(['a', 'b']), 'map', null)?.left, 2);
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

const part = (id, ok = false) => ({ id, ok, name: id, words: id });
const repairable = (parts, more) => {
  const made = model(['a', 'b', 'c'], more);
  return { ...made, webui: { ...made.webui, repair: { left: parts.filter((one) => !one.ok).length, parts } } };
};

void test('a setup with wrong parts leads to its steps, and names the parts', () => {
  const strip = document.createElement('div');
  const parts = [part('who', true), part('map'), part('stories'), part('rules'), part('board')];
  drawSetupNote(strip, repairable(parts), 'home', { storage: storage() });
  assert.match(strip.textContent, /3 things left to set up/u);
  assert.match(strip.textContent, /The map, the stories, the rules and the board need a repair\./u);
  const link = strip.querySelector('a');
  assert.deepEqual([link.getAttribute('href'), link.textContent], ['#start', 'Fix it step by step']);
  assert.deepEqual(
    [...strip.querySelectorAll('button')].map((one) => one.textContent),
    ['Later'],
  );
  drawSetupNote(strip, repairable([part('map')]), 'home', { storage: storage() });
  assert.match(strip.textContent, /The map needs a repair\./u);
  drawSetupNote(strip, repairable([part('map')]), 'start', { storage: storage() });
  assert.equal(strip.hidden, true, 'the page of the steps has no strip');
});

void test('while something blocks Start the steps come first and the chat second', () => {
  const strip = document.createElement('div');
  const drafts = [];
  const draft = (...sent) => drafts.push(sent);
  drawSetupNote(strip, repairable([part('board')], { blocking: 1 }), 'home', { storage: storage(), draft });
  assert.match(strip.textContent, /1 of them blocks Start\. The board needs a repair\./u);
  assert.ok(strip.querySelector('a.primary'));
  press(strip, 'Let a chat do all of it');
  assert.deepEqual(drafts, [[PROMPT, { mode: 'auto' }]]);
});

void test('Not now on the page of the steps hides the strip like Later', () => {
  const kept = storage();
  const now = repairable([part('map')]);
  laterSetup(now, kept);
  assert.equal(setupNote(now, 'home', kept), null);
});
