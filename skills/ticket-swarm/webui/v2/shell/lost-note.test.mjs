import { FakeEl } from '../../../fixtures/view-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remoteRefusal } from '../../server/webui-trust.mjs';

const { lostNote, lostWords } = await import('./lost-note.mjs');

const NOW = new Date(2026, 0, 5, 14, 32, 30).getTime();
const lost = (over = {}) => ({
  state: 'lost',
  heard: NOW - 20e3,
  tryAt: NOW + 7500,
  trying: false,
  words: null,
  away: true,
  offline: false,
  now: NOW,
  ...over,
});

void test('on the phone the strip counts down to the next try, with the time of the state shown', () => {
  assert.deepEqual(lostWords(lost()), {
    tone: 'amber',
    mark: 'pc-lost',
    title: 'Your PC cannot be reached',
    lines: [['Next try in 8 s.', 'Read only, as of 14:32.']],
    act: 'Try now',
  });
});

void test('at the desk the strip says that Delamain is not running', () => {
  assert.equal(lostWords(lost({ away: false })).title, 'Delamain is not running');
  assert.equal(lostWords(lost({ away: false, offline: true })).title, 'Delamain is not running');
});

void test('during a try the spinner takes the place of the icon', () => {
  const words = lostWords(lost({ trying: true, tryAt: null }));
  assert.equal(words.mark, 'trying');
  assert.equal(words.lines[0][0], 'Trying again now.');
});

void test('lost for long turns red and says what to check at the PC', () => {
  const words = lostWords(lost({ heard: NOW - 12.5 * 60e3 }));
  assert.equal(words.tone, 'red');
  assert.equal(words.title, 'No answer for 12 minutes');
  assert.deepEqual(words.lines[0], ['Your PC may be off or asleep, or Remote control is off there.']);
  assert.match(lostWords(lost({ heard: NOW - 12.5 * 60e3, away: false })).lines[0][0], /not running/u);
});

void test('a phone that is offline says so and has no button', () => {
  const words = lostWords(lost({ offline: true }));
  assert.equal(words.title, 'This phone is offline');
  assert.equal(words.tone, 'amber');
  assert.equal(words.act, null);
});

const refusalTo = (headers) => remoteRefusal({ headers, socket: { localPort: 4321 } });

void test('each 403 of the server has its own words and Try again', () => {
  const off = refusalTo({ host: 'maple-desk.example.ts.net' });
  assert.equal(lostWords(lost({ state: 'refused', words: off })).title, 'Remote control is off');
  const other = 'Only the owner can open Delamain through Tailscale.';
  assert.equal(lostWords(lost({ state: 'refused', words: other })).title, 'This login may not enter');
  const unknown = lostWords(lost({ state: 'refused', words: 'Something else.' }));
  assert.equal(unknown.title, 'Your PC refused this page');
  assert.equal(unknown.act, 'Try again');
});

function drawn(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
  const el = new FakeEl('section');
  el.hidden = true;
  const page = globalThis.document.documentElement;
  page.toggleAttribute = (name, on) => {
    page.dataset[name] = on;
  };
  const presses = [];
  const note = lostNote(el, { again: () => presses.push('again'), away: () => true });
  const [mark, text, button] = el.children;
  return { el, note, mark, text, button, page };
}

void test('the strip shows while the PC is away, says that it is back for 3 s, and goes away by itself', (t) => {
  const { el, note, text, button, page } = drawn(t);
  assert.equal(note.reason(), null);
  note.show('lost', { heard: NOW, tryAt: NOW + 4e3, trying: false, words: null });
  assert.equal(el.hidden, false);
  assert.equal(page.dataset['data-away'], true);
  assert.equal(note.reason(), 'Your PC cannot be reached.');
  const [title] = text.children;
  assert.equal(title.getAttribute('role'), 'status');
  assert.equal(title.textContent, 'Your PC cannot be reached');
  assert.match(text.textContent, /Next try in 4 s\./u);
  t.mock.timers.tick(1000);
  assert.match(text.textContent, /Next try in 3 s\./u);
  assert.equal(text.children[0], title, 'the countdown does not touch the status');
  note.show('lost', { heard: NOW, tryAt: null, trying: true, words: null });
  assert.equal(button.disabled, true);
  note.show('live', { heard: NOW, tryAt: null, trying: false, words: null });
  assert.equal(title.textContent, 'Your PC is back');
  assert.equal(button.hidden, true);
  assert.equal(page.dataset['data-away'], false);
  assert.equal(note.reason(), null);
  t.mock.timers.tick(2999);
  assert.equal(el.hidden, false);
  t.mock.timers.tick(1);
  assert.equal(el.hidden, true);
});
