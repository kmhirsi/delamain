import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { placed } from './threat-model.mjs';
import { diskTree } from './threat-tree.mjs';

export const NOTES_DIR = '.claude/swarm/design';
export const REPEATS = ['Same decision in several places', 'Knowledge copied', 'Same steps, small differences'];
const CHAT_FILE = 'chat.json';
const TITLE_MAX = 240;
const TEXT_MAX = 1200;
const SMELL_MAX = 60;
const QUOTE_MIN = 3;
const PLACES_MAX = 40;

const listOf = (value) => (Array.isArray(value) ? value : []);
const oneLine = (value, max) => (typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ').trim().slice(0, max) : '');
const firstLine = (value) =>
  typeof value === 'string'
    ? oneLine(
        value.split('\n').find((line) => line.trim()),
        TEXT_MAX,
      )
    : '';

export function placeAt({ path: file, line, quote } = {}, tree) {
  const text = firstLine(quote);
  if (typeof file !== 'string' || text.length < QUOTE_MIN || !tree.has(file)) {
    return null;
  }
  const at = placed({ file, line: Number.isInteger(line) && line > 0 ? line : 1, text }, tree).line;
  return at === null ? null : { path: file, line: at, quote: text };
}

const spotOf = (place) => `${place.path}:${place.line}`;

export function noteAt(given, tree) {
  const [title, cost, fix] = [
    oneLine(given?.title, TITLE_MAX),
    oneLine(given?.cost, TEXT_MAX),
    oneLine(given?.fix, TEXT_MAX),
  ];
  if (!title || !cost || !fix) {
    return { title, why: 'it needs a title, a cost and a fix' };
  }
  const smell = oneLine(given.smell, SMELL_MAX);
  const found = listOf(given.places)
    .slice(0, PLACES_MAX)
    .map((place) => placeAt(place, tree))
    .filter(Boolean);
  const places = [...new Map(found.map((place) => [spotOf(place), place])).values()];
  const needed = REPEATS.includes(smell) ? 2 : 1;
  if (places.length < needed) {
    return { title, why: `the code holds ${places.length} of the ${needed} places it needs` };
  }
  return { title, note: { title, cost, fix, smell, places } };
}

export function checkNotes(given, tree) {
  const read = listOf(given).map((one) => noteAt(one, tree));
  return {
    notes: read.flatMap((one) => (one.note ? [one.note] : [])),
    dropped: read.filter((one) => !one.note).map(({ title, why }) => ({ title: title || 'A note with no title', why })),
  };
}

const idOf = ({ smell, places: [{ path: file, quote }] }) =>
  createHash('sha256').update([smell, file, quote].join('\n')).digest('hex').slice(0, 12);

function readRuns(root) {
  const dir = path.join(root, ...NOTES_DIR.split('/'));
  let names;
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const run = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
      return Array.isArray(run?.notes) ? [run] : [];
    } catch {
      return [];
    }
  });
}

export function notesOf(root, tree = diskTree(root)) {
  const runs = readRuns(root).toSorted((a, b) => String(a.at).localeCompare(String(b.at)));
  const notes = runs.flatMap((run) => checkNotes(run.notes, tree).notes);
  return [...new Map(notes.map((note) => [idOf(note), note])).values()];
}

export function noteFindings(notes, files = []) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  return notes.map((note, at) => {
    const named = [...new Set(note.places.map((place) => place.path))];
    return {
      id: `design:${idOf(note)}`,
      kind: 'design',
      severity: 'warning',
      title: note.title,
      measure: `${note.places.length} place${note.places.length === 1 ? '' : 's'}`,
      weight: notes.length - at,
      text: `${note.cost} ${note.fix}`,
      names: note.smell ? [note.smell] : [],
      spots: note.places.map(spotOf),
      files: named,
      place: named[0],
      parts: [...new Set(named.map((file) => partOf.get(file)).filter(Boolean))],
    };
  });
}

export function takeNotes(root, input, { now = Date.now() } = {}) {
  if (!Array.isArray(input?.notes)) {
    return { ok: false, error: 'Give "notes" as a list. An empty list is a good answer.' };
  }
  const { notes, dropped } = checkNotes(input.notes, diskTree(root));
  const dir = path.join(root, ...NOTES_DIR.split('/'));
  const file = path.join(dir, CHAT_FILE);
  let old = [];
  try {
    old = listOf(JSON.parse(readFileSync(file, 'utf8')).notes);
  } catch {}
  const kept = new Map([...checkNotes(old, diskTree(root)).notes, ...notes].map((note) => [idOf(note), note]));
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify({ at: new Date(now).toISOString(), notes: [...kept.values()] }, null, 2)}\n`);
  return { ok: true, notes, dropped };
}
