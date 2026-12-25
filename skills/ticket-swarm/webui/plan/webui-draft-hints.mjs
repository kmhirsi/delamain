import { BUILTIN_PROFILES, unitOf } from '../../runner/interface-files.mjs';

export function sectionOf(body, name) {
  const lines = String(body ?? '').split(/\r?\n/u);
  const title = `## ${name}`.toLowerCase();
  const start = lines.findIndex((l) => l.trim().toLowerCase() === title);
  if (start === -1) {
    return null;
  }
  const next = lines.findIndex((l, i) => i > start && /^#{1,6}\s/u.test(l.trim()));
  return lines.slice(start + 1, next === -1 ? undefined : next);
}

const SEAM_TEXT = {
  'no-seam': 'No test seam',
  'empty-seam': 'Test seam is empty',
  'docs-only': 'Docs only: say Tests: none',
};

const isDocPath = (path) => /\.md$/iu.test(path) || /(^|\/)docs\//iu.test(path);

function isDocsOnly(ticket, body) {
  const text = `${ticket?.title ?? ''}\n${body}`;
  if (/\bdocs only\b/iu.test(text)) {
    return true;
  }
  const files = [...text.matchAll(/[\w./-]+\.[A-Za-z]{2,8}\b/gu)].map((m) => m[0].replace(/\\/gu, '/'));
  return files.length > 0 && files.every((f) => isDocPath(f));
}

function seamKind(ticket, body) {
  if (body.split(/\r?\n/u).some((l) => l.trim() === 'Tests: none')) {
    return null;
  }
  const lines = sectionOf(body, 'Test seam');
  if (lines !== null && lines.some((l) => l.trim() !== '')) {
    return null;
  }
  if (isDocsOnly(ticket, body)) {
    return 'docs-only';
  }
  return lines === null ? 'no-seam' : 'empty-seam';
}

function unknownUnit(ticket, body, units) {
  const unit = ticket?.unit || unitOf({ body });
  if (!units || !unit || Object.hasOwn(BUILTIN_PROFILES, unit)) {
    return null;
  }
  return units.some((u) => (u?.name ?? u) === unit) ? null : unit;
}

const LESSON_CHECKS = [
  [/test seam/iu, (failed) => failed.seam],
  [/too large|split/iu, (failed) => failed.large],
];

export function warnings(ticket, lessons = [], units = undefined) {
  const body = String(ticket?.body ?? '');
  const seam = seamKind(ticket, body);
  const items = (sectionOf(body, 'Acceptance criteria') ?? []).filter((l) => /^\s*[-*]\s*\[[ xX]\]/u.test(l));
  const failed = { seam: seam !== null, large: items.length > 6 };
  const out = [];
  if (seam) {
    out.push({ kind: seam, text: SEAM_TEXT[seam] });
  }
  if (failed.large) {
    out.push({ kind: 'too-large', text: 'Too large: split' });
  }
  const unit = unknownUnit(ticket, body, units);
  if (unit !== null) {
    out.push({ kind: 'unknown-unit', text: `unit "${unit}" is not in docs/agents/pipeline.json` });
  }
  const seen = new Set();
  for (const lesson of lessons) {
    if (lesson?.status !== 'applied' || !lesson.title || seen.has(lesson.id ?? lesson.title)) {
      continue;
    }
    const check = LESSON_CHECKS.find(([re]) => re.test(lesson.title));
    if (check && check[1](failed)) {
      seen.add(lesson.id ?? lesson.title);
      out.push({ kind: 'lesson', text: `Lesson: ${lesson.title}`, lesson: lesson.title });
    }
  }
  return out;
}

export function estimate(tickets, history = []) {
  let costUsd = 0;
  let rounds = 0;
  let found = false;
  for (const ticket of tickets) {
    const model = (ticket?.model ?? '').toLowerCase();
    const same = history.filter((h) => (h?.model ?? '').toLowerCase() === model);
    if (same.length === 0) {
      continue;
    }
    found = true;
    costUsd += same.reduce((a, h) => a + (h.costUsd ?? 0), 0) / same.length;
    rounds += same.reduce((a, h) => a + (h.rounds ?? 0), 0) / same.length;
  }
  return found ? { costUsd, rounds } : null;
}
