import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readLines, readText } from '../../runner/interface-files.mjs';

export const STATUSES = ['new', 'applied', 'verified', 'dismissed'];
export const METRICS = {
  spend: 'down',
  landed: 'up',
  firstPass: 'up',
  roundsToPass: 'down',
  costPerLanded: 'down',
  wasted: 'down',
};
export const KINDS = ['rubric', 'size-check', 'prompt'];
export const ROLES = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'];
const SCOPES = new Set(['repo', 'all']);
const ORDER = { new: 0, applied: 1, verified: 2 };

export const NOTES = 'docs/agents/board.md';
const NOTES_TITLE = '# Project board: repo notes';
const HEAD = '## Lessons';
const HEAD_TEXT = 'The Web UI retro writes this list: one lesson a line, with its data at the end.';
const MARK = /<!-- lesson (?<data>\{.*\}) -->\s*$/u;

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

export const lessonId = (title) => createHash('sha1').update(oneLine(title).toLowerCase()).digest('hex').slice(0, 12);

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

export function listLessons({ root, home }) {
  const repo = parsed(notesLessons(root)).filter((l) => l.scope === 'repo');
  const all = parsed(readLines(allFile(home))).filter((l) => l.scope === 'all');
  return [...repo, ...all];
}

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

function improved(metric, before, value) {
  if (!Object.hasOwn(METRICS, metric) || typeof before !== 'number' || typeof value !== 'number') {
    return false;
  }
  return METRICS[metric] === 'up' ? value > before : value < before;
}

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
