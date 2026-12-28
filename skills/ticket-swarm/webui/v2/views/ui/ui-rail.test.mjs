import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partShown, pinHeld, settling } from './ui-rail.mjs';

const SECTIONS = [
  { part: 'screens', top: -900, bottom: 40 },
  { part: 'changes', top: 60, bottom: 900 },
  { part: 'mark', top: 940, bottom: 980 },
  { part: 'words', top: 990, bottom: 1000 },
];
const VIEW = { top: 0, bottom: 800 };
const at = (top) => [{ part: 'mark', top }];
const moved = (by) => SECTIONS.map(({ part, top, bottom }) => ({ part, top: top + by, bottom: bottom + by }));

test('the list marks the section at the top of the page', () => {
  assert.equal(partShown(SECTIONS, VIEW), 'changes');
  assert.equal(partShown(moved(900), VIEW), 'screens');
  assert.equal(partShown(moved(2000), VIEW), 'screens');
});

test('the end of the page marks the last section, too short to reach the top', () => {
  assert.equal(partShown(moved(-300), { ...VIEW, atEnd: true }), 'words');
});

test('a pressed section stays marked while it is on the page, and only then', () => {
  assert.equal(partShown(moved(-300), { ...VIEW, atEnd: true, pin: 'mark' }), 'mark');
  assert.equal(partShown(SECTIONS, { ...VIEW, pin: 'mark' }), 'changes');
});

test('content that loads above a pressed section does not let go of it, a scroll does', () => {
  const pin = { part: 'mark', top: 500, at: 100 };
  assert.equal(pinHeld(pin, 780, at(100)), true, 'the browser kept the section in place');
  assert.equal(pinHeld(pin, 780, at(400)), true, 'the section moved down, the page did not scroll');
  assert.equal(pinHeld(pin, 700, at(480)), false);
  assert.equal(pinHeld(null, 0, at(0)), false);
});

test('a pressed section is kept in place while the page settles, until the user moves it by hand', () => {
  const pin = { since: 1000 };
  assert.equal(settling(pin, 1500, 900), true);
  assert.equal(settling(pin, 1500, 1200), false);
  assert.equal(settling(pin, 3500, 900), false);
  assert.equal(settling(null, 1500, 900), false);
});
