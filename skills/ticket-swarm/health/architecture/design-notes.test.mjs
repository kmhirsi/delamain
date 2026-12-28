import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { lensesOf } from './architecture-findings.mjs';
import { NOTES_DIR, checkNotes, noteFindings, notesOf, takeNotes } from './design-notes.mjs';
import { diskTree } from './threat-tree.mjs';

function repoOf(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-notes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'a.py'), 'import os\n\nLIMIT = 40\n');
  writeFileSync(path.join(root, 'b.py'), 'LIMIT = 40\n');
  return root;
}

const place = (file, line) => ({ path: file, line, quote: 'LIMIT = 40' });
const note = (more = {}) => ({
  title: 'The limit is written in two places.',
  cost: 'Raise it in one place, and the other still stops users at 40.',
  fix: 'Import it from a.py.',
  smell: 'Knowledge copied',
  places: [place('a.py', 1), place('b.py', 1)],
  ...more,
});

function keep(root, name, run) {
  const dir = path.join(root, NOTES_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), typeof run === 'string' ? run : JSON.stringify(run));
}

test('a note is kept with the lines where the code is now, and one the code does not hold is left out with why', (t) => {
  const tree = diskTree(repoOf(t));
  const { notes, dropped } = checkNotes(
    [
      note(),
      note({ title: 'One place only', places: [place('a.py', 3), place('a.py', 3)] }),
      note({ title: 'Outside', smell: 'Shallow module', places: [place('../a.py', 1)] }),
      note({ title: 'No cost', cost: ' ' }),
      null,
    ],
    tree,
  );
  assert.deepEqual(
    notes.map((one) => one.places.map((at) => [at.path, at.line])),
    [
      [
        ['a.py', 3],
        ['b.py', 1],
      ],
    ],
  );
  assert.deepEqual(
    dropped.map((one) => one.title),
    ['One place only', 'Outside', 'No cost', 'A note with no title'],
  );
  assert.match(dropped[0].why, /1 of the 2 places/u);
});

test('a note leaves by itself when its code is mended, and a file that cannot be read stops nothing', (t) => {
  const root = repoOf(t);
  keep(root, 'p7.json', { at: '2026-01-01', notes: [note()] });
  keep(root, 'p8.json', '{ broken');
  keep(root, 'p9.json', { notes: 'none' });
  assert.equal(notesOf(root).length, 1);
  writeFileSync(path.join(root, 'b.py'), 'from a import LIMIT\n');
  assert.deepEqual(notesOf(root), []);
  assert.deepEqual(notesOf(path.join(root, 'nowhere')), []);
});

test('the same note of two reviews is one, in the words of the later review', (t) => {
  const root = repoOf(t);
  keep(root, 'p8.json', { at: '2026-01-02', notes: [note({ title: 'Later' })] });
  keep(root, 'p9.json', { at: '2026-01-01', notes: [note({ title: 'Earlier' })] });
  assert.deepEqual(
    notesOf(root).map((one) => one.title),
    ['Later'],
  );
});

test('notes are findings of the Structure lens, and an accepted one leaves the list with its reason', (t) => {
  const notes = notesOf(
    (() => {
      const root = repoOf(t);
      keep(root, 'p7.json', { at: '2026-01-01', notes: [note()] });
      return root;
    })(),
  );
  const snapshot = { findings: [], files: [{ path: 'a.py', part: 'Store' }] };
  const [found] = lensesOf(snapshot, { notes }).structure;
  assert.deepEqual(
    [found.kind, found.lens, found.measure, found.parts],
    ['design', 'structure', '2 places', ['Store']],
  );
  assert.deepEqual(found.spots, ['a.py:3', 'b.py:1']);
  assert.equal(noteFindings(notes)[0].id, found.ref);
  const exceptions = [{ id: found.ref, reason: 'They will differ soon.' }];
  const { structure, accepted } = lensesOf({ ...snapshot, exceptions }, { notes });
  assert.deepEqual([structure.length, accepted[0].accepted.reason], [0, 'They will differ soon.']);
});

test('notes from a chat add to the ones before, and an empty review is a good answer', (t) => {
  const root = repoOf(t);
  assert.equal(takeNotes(root, {}).ok, false);
  assert.deepEqual(takeNotes(root, { notes: [] }), { ok: true, notes: [], dropped: [] });
  takeNotes(root, { notes: [note()] });
  const { notes } = takeNotes(root, {
    notes: [note({ smell: 'Shallow module', places: [place('b.py', 1)], title: 'Other' })],
  });
  assert.equal(notes.length, 1);
  assert.deepEqual(
    notesOf(root).map((one) => one.title),
    ['The limit is written in two places.', 'Other'],
  );
});
