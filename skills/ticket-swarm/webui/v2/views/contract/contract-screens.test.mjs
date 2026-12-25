import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screensSection } from './contract-screens.mjs';

const row = (id, more = {}) => ({
  id,
  name: id,
  target: 'web-pc',
  before: `/${id}-before.png`,
  after: `/${id}-after.png`,
  words: ['Before', 'After'],
  say: 'Changed',
  tone: null,
  ...more,
});

const pressed = (el) => el.querySelectorAll('[aria-pressed="true"]').map((one) => one.getAttribute('data-row'));

test('the picked screen stands large, before and after, beside the list', () => {
  const el = screensSection({ rows: [row('home'), row('notes')], picked: 'notes', pick() {} });

  assert.deepEqual(pressed(el), ['notes']);
  assert.match(el.querySelector('.ct-shot').textContent, /BeforeAfternotes · Changed$/u);
  assert.deepEqual(
    el
      .querySelector('.ct-shot')
      .querySelectorAll('img')
      .map((one) => one.getAttribute('src')),
    ['/notes-after.png', '/notes-before.png'],
  );
});

test('a press shows the screen at once and tells the host', () => {
  const told = [];
  const el = screensSection({ rows: [row('home'), row('screen/notes')], picked: 'gone', pick: (id) => told.push(id) });
  assert.deepEqual(pressed(el), ['home']);

  el.querySelector('[data-screen="notes"]').fire('click');
  assert.deepEqual(told, ['screen/notes']);
  assert.deepEqual(pressed(el), ['screen/notes']);
  assert.match(el.querySelector('.ct-shot').textContent, /screen\/notes/u);
});

test('the screens that look the same are folded, unless one of them is picked', () => {
  const rows = [row('home'), row('a', { say: 'Same' }), row('b', { say: 'Same' })];
  const fold = (picked) => screensSection({ rows, picked, pick() {} }).querySelector('details');

  assert.match(fold('home').textContent, /^2 screens look the same/u);
  assert.equal(fold('home').hasAttribute('open'), false);
  assert.equal(fold('b').hasAttribute('open'), true);
});

test('a screen with one picture or none is said so, with its tone', () => {
  const rows = [
    row('new', { after: null, say: 'Not built yet', tone: 'amber' }),
    row('bare', { before: null, after: null }),
  ];
  const el = screensSection({ rows, picked: 'bare', pick() {} });

  assert.match(el.querySelector('.ct-shot').textContent, /No picture of this screen yet\./u);
  assert.equal(el.querySelector('small').getAttribute('data-tone'), 'amber');
  assert.match(screensSection({ rows: [], picked: null, pick() {} }).textContent, /No screen to show yet/u);
});
