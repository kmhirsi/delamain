import assert from 'node:assert/strict';
import { test } from 'node:test';
import { walkFailed, walkNotes } from './design-walk.mjs';

const ok = { ok: true, held: 0, blocked: [], errors: [], skipped: [], loginWall: false, overflow: false };

test('a clean walk has no notes and no failure', () => {
  assert.deepEqual(walkNotes(ok), []);
  assert.equal(walkFailed(ok), null);
  assert.equal(walkFailed(null), null);
  assert.deepEqual(walkNotes(null), []);
});

test('a failed walk gives its reason in red, and no notes', () => {
  const walk = { ok: false, reason: 'No web app found in this repo.' };
  assert.deepEqual(walkFailed(walk), {
    tone: 'red',
    title: 'The walk of the app did not finish.',
    text: 'No web app found in this repo.',
  });
  assert.deepEqual(walkNotes(walk), []);
  assert.match(walkFailed({ ok: false }).text, /Walk the app again/u);
});

test('each finding of the walk gets its own note, the loudest first', () => {
  const notes = walkNotes({
    ...ok,
    loginWall: true,
    errors: ['x is undefined', 'y'],
    skipped: [{ label: 'Delete', why: 'could change data, and the walk ran out of room' }],
    overflow: true,
    held: 1,
    blocked: ['fonts.example.com'],
  });
  assert.deepEqual(
    notes.map((note) => [note.tone, note.title]),
    [
      ['amber', 'The walk stopped at a login.'],
      ['red', 'The app threw 2 errors during the walk.'],
      ['amber', '1 control was not pressed.'],
      ['amber', 'On a phone, the first screen is wider than the screen.'],
      ['blue', 'The walk kept the app to itself.'],
    ],
  );
  assert.equal(notes[1].text, 'First: x is undefined');
  assert.equal(notes[2].text, 'Delete (could change data, and the walk ran out of room)');
  assert.equal(notes[4].text, '1 save or send held back, so no data changed; calls to fonts.example.com blocked.');
});

test('long lists are cut after four', () => {
  const skipped = ['A', 'B', 'C', 'D', 'E', 'F'].map((label) => ({ label, why: 'leaves the app' }));
  const [note] = walkNotes({ ...ok, skipped });
  assert.equal(note.title, '6 controls were not pressed.');
  assert.match(note.text, /D \(leaves the app\) and 2 more$/u);
});
