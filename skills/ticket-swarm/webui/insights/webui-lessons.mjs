// The lessons store of the Web UI retro (SPEC 5.7). A lesson for all repos goes to `<home>/.claude/swarm/lessons.jsonl`;
// a lesson of this repo goes to the "Lessons" section of the repo notes, `docs/agents/board.md`, one line each.
// A lesson goes New, Applied, Verified; a dismissed lesson stays dismissed, so that a new retro does not bring it back.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readLines, readText } from '../../runner/interface-files.mjs';

export const STATUSES = ['new', 'applied', 'verified', 'dismissed'];
/** The insight tiles a lesson can watch, and the way each one improves. */
export const METRICS = {
  spend: 'down',
  landed: 'up',
  firstPass: 'up',
  roundsToPass: 'down',
  costPerLanded: 'down',
  wasted: 'down',
};
/** What a lesson changes: the planned-model rubric, a size check of Plan, or a line of an agent prompt. */
export const KINDS = ['rubric', 'size-check', 'prompt'];
export const ROLES = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'];
const SCOPES = new Set(['repo', 'all']);
const ORDER = { new: 0, applied: 1, verified: 2 };

export const NOTES = 'docs/agents/board.md';
const NOTES_TITLE = '# Project board: repo notes';
const HEAD = '## Lessons';
const HEAD_TEXT = 'The Web UI retro writes this list: one lesson a line, with its data at the end.';
const MARK = /<!-- lesson (?<data>\{.*\}) -->\s*$/u;

/** Bad input or a refused change; `status` is the HTTP status. */
export class LessonError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'LessonError';
    this.status = status;
  }
}

const allFile = (home) => path.join(home, '.claude', 'swarm', 'lessons.jsonl');
export const notesFile = (root) => path.join(root, ...NOTES.split('/'));
export const oneLine = (text) =>
  String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();

/** The id of a lesson: the same title gives the same id, so that a retro finds a lesson it gave before. */
export const lessonId = (title) => createHash('sha1').update(oneLine(title).toLowerCase()).digest('hex').slice(0, 12);

/** A string action, or `{ kind, label, text, role? }`. */
function actionOf(action) {
  if (typeof action === 'string' && action.trim()) {
    return action.trim();
  }
  const { kind, label, text, role } = action ?? {};
  if (!KINDS.includes(kind) || typeof text !== 'string' || !text.trim()) {
    throw new LessonError(400, `A lesson action needs a kind (${KINDS.join(', ')}) and a text.`);
  }
  if (role !== undefined && !ROLES.includes(role)) {
    throw new LessonError(400, `The role of an action must be one of ${ROLES.join(', ')}.`);
  }
  return { kind, label: oneLine(label) || oneLine(text), text: oneLine(text), ...(role ? { role } : {}) };
}

/**
 * A checked lesson. Throws a LessonError for a bad one.
 * @returns {{ id: string, title: string, evidence: string, tickets: number[], scope: 'repo' | 'all',
 *   metric: string | null, before: number | null, status: string, action: string | object }}
 */
export function lessonOf(raw) {
  const title = oneLine(raw?.title);
  if (!title) {
    throw new LessonError(400, 'A lesson needs a title.');
  }
  if (!SCOPES.has(raw.scope)) {
    throw new LessonError(400, 'The scope of a lesson is repo or all.');
  }
  const status = raw.status ?? 'new';
  if (!STATUSES.includes(status)) {
    throw new LessonError(400, `The status of a lesson is one of ${STATUSES.join(', ')}.`);
  }
  const { metric = null, before = null } = raw;
  if (metric !== null && !Object.hasOwn(METRICS, metric)) {
    throw new LessonError(400, `The metric of a lesson is one of ${Object.keys(METRICS).join(', ')}.`);
  }
  const extra = Object.fromEntries(['appliedAt', 'verifiedAt', 'after'].map((k) => [k, raw[k]]).filter(([, v]) => v));
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : lessonId(title),
    title,
    evidence: String(raw.evidence ?? ''),
    tickets: Array.isArray(raw.tickets) ? raw.tickets.filter((n) => Number.isSafeInteger(n)) : [],
    scope: raw.scope,
    metric,
    before: typeof before === 'number' && Number.isFinite(before) ? before : null,
    status,
    action: actionOf(raw.action),
    ...extra,
  };
}

/** The lessons that a store holds; a line that is no lesson is left out. */
function parsed(raws) {
  return raws.flatMap((raw) => {
    try {
      return [lessonOf(raw)];
    } catch {
      return [];
    }
  });
}

function notesLessons(root) {
  const lines = readText(notesFile(root)).split(/\r?\n/u);
  return lines.flatMap((line) => {
    try {
      const data = MARK.exec(line)?.groups.data;
      return data ? [JSON.parse(data)] : [];
    } catch {
      return [];
    }
  });
}

/** The parts of the notes: the lines before the Lessons section, and the lines after it. */
export function notesParts(root) {
  const text = readText(notesFile(root));
  const lines = text ? text.replace(/\s+$/u, '').split(/\r?\n/u) : [NOTES_TITLE];
  const head = lines.indexOf(HEAD);
  if (head === -1) {
    return { top: lines, section: [], rest: [], has: false };
  }
  const found = lines.findIndex((line, i) => i > head && line.startsWith('## '));
  const next = found === -1 ? lines.length : found;
  return { top: lines.slice(0, head), section: lines.slice(head, next), rest: lines.slice(next), has: true };
}

export const trimEnd = (lines) => lines.slice(0, lines.findLastIndex((l) => l.trim()) + 1);

function noteLine(lesson) {
  const action = typeof lesson.action === 'string' ? lesson.action : lesson.action.label;
  // `<` and `>` in the data could end the comment.
  const data = JSON.stringify(lesson)
    .replaceAll('<', String.raw`<`)
    .replaceAll('>', String.raw`>`);
  return `- ${lesson.title} (${lesson.status}): ${action}. <!-- lesson ${data} -->`;
}

function writeNotes(root, lessons) {
  const { top, rest, has } = notesParts(root);
  if (!has && lessons.length === 0) {
    return;
  }
  const section = [HEAD, '', HEAD_TEXT, '', ...lessons.map((l) => noteLine(l))];
  const lines = [...trimEnd(top), '', ...section, ...(rest.length > 0 ? ['', ...rest] : [])];
  mkdirSync(path.dirname(notesFile(root)), { recursive: true });
  writeFileSync(notesFile(root), `${lines.join('\n')}\n`);
}

function writeAll(home, lessons) {
  const file = allFile(home);
  if (lessons.length === 0 && !readText(file)) {
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, lessons.map((l) => `${JSON.stringify(l)}\n`).join(''));
}

function writeLessons({ root, home }, lessons) {
  writeAll(
    home,
    lessons.filter((l) => l.scope === 'all'),
  );
  writeNotes(
    root,
    lessons.filter((l) => l.scope === 'repo'),
  );
}

/**
 * Every stored lesson: the lessons of the repo `root`, then the lessons for all repos of the user folder `home`.
 * @param {{ root: string, home: string }} where
 */
export function listLessons({ root, home }) {
  const repo = parsed(notesLessons(root)).filter((l) => l.scope === 'repo');
  const all = parsed(readLines(allFile(home))).filter((l) => l.scope === 'all');
  return [...repo, ...all];
}

/**
 * Add the lessons of a retro. A lesson that is stored and no longer new keeps its status: a dismissed lesson
 * does not come back. Throws a LessonError, and stores nothing, when one lesson is bad. Returns every lesson.
 * @param {{ root: string, home: string, lessons: object[] }} input
 */
export function saveLessons({ root, home, lessons }) {
  if (!Array.isArray(lessons)) {
    throw new LessonError(400, 'The lessons must be a list.');
  }
  const fresh = lessons.map((raw) => lessonOf({ ...raw, status: 'new' }));
  const byId = new Map(listLessons({ root, home }).map((l) => [l.id, l]));
  for (const lesson of fresh) {
    if ((byId.get(lesson.id)?.status ?? 'new') === 'new') {
      byId.set(lesson.id, lesson);
    }
  }
  const all = [...byId.values()];
  writeLessons({ root, home }, all);
  return all;
}

/** The stored lesson `id` that may move to `status`. Throws a LessonError when it cannot. */
export function movable({ root, home, id, status }) {
  if (!STATUSES.includes(status)) {
    throw new LessonError(400, `The status of a lesson is one of ${STATUSES.join(', ')}.`);
  }
  const lesson = listLessons({ root, home }).find((l) => l.id === id);
  if (!lesson) {
    throw new LessonError(404, 'No such lesson.');
  }
  const from = lesson.status;
  const back = status === 'dismissed' ? from === 'verified' : ORDER[status] < ORDER[from];
  if (from !== status && (from === 'dismissed' || back)) {
    throw new LessonError(409, `A lesson that is ${from} cannot become ${status}.`);
  }
  return lesson;
}

/**
 * Move the lesson `id` to `status`. Only forward: New, Applied, Verified; Dismiss from New or Applied.
 * Returns the changed lesson.
 * @param {{ root: string, home: string, id: string, status: string, now?: Date }} input
 */
export function setStatus({ root, home, id, status, now = new Date() }) {
  const lesson = movable({ root, home, id, status });
  if (lesson.status === status) {
    return lesson;
  }
  const stamp = { applied: 'appliedAt', verified: 'verifiedAt' }[status];
  const next = { ...lesson, status, ...(stamp ? { [stamp]: now.toISOString() } : {}) };
  writeLessons(
    { root, home },
    listLessons({ root, home }).map((l) => (l.id === id ? next : l)),
  );
  return next;
}

/** True when `value` of the tile `metric` is better than `before`. */
function improved(metric, before, value) {
  if (!Object.hasOwn(METRICS, metric) || typeof before !== 'number' || typeof value !== 'number') {
    return false;
  }
  return METRICS[metric] === 'up' ? value > before : value < before;
}

/**
 * Verify each applied lesson whose number improved: its tile in `insights` (the result of `insightsOf`, or its
 * tiles) is better than `before`. A range with no landed ticket verifies nothing. Returns every lesson.
 * @param {{ root: string, home: string, insights: { tiles?: { id: string, value: number }[] } | object[],
 *   now?: Date }} input
 */
export function verify({ root, home, insights, now = new Date() }) {
  const tiles = Array.isArray(insights) ? insights : (insights?.tiles ?? []);
  const value = (id) => tiles.find((t) => t.id === id)?.value;
  const lessons = listLessons({ root, home });
  if (value('landed') === 0) {
    return lessons;
  }
  const done = lessons.filter((l) => l.status === 'applied' && improved(l.metric, l.before, value(l.metric)));
  for (const lesson of done) {
    Object.assign(lesson, { status: 'verified', verifiedAt: now.toISOString(), after: value(lesson.metric) });
  }
  if (done.length > 0) {
    writeLessons({ root, home }, lessons);
  }
  return lessons;
}
