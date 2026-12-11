// The hints of a Plan draft (SPEC 5.5): the warnings of a ticket and the estimate from similar past tickets.
// Both are pure. `webui-draft.mjs` re-exports them.
import { BUILTIN_PROFILES, unitOf } from '../../runner/pipeline/pipeline-profiles.mjs';

/** The lines under the heading `## name` of `body`, up to the next heading; null when there is no such heading. */
function sectionOf(body, name) {
  const lines = String(body ?? '').split(/\r?\n/u);
  const title = `## ${name}`.toLowerCase();
  const start = lines.findIndex((l) => l.trim().toLowerCase() === title);
  if (start === -1) {
    return null;
  }
  const next = lines.findIndex((l, i) => i > start && /^#{1,6}\s/u.test(l.trim()));
  return lines.slice(start + 1, next === -1 ? undefined : next);
}

/** The text of each warning kind that is about the test seam. */
const SEAM_TEXT = {
  'no-seam': 'No test seam',
  'empty-seam': 'Test seam is empty',
  'docs-only': 'Docs only: say Tests: none',
};

/** Whether a path names a documentation file: `.md`, or under `docs/`. */
const isDocPath = (path) => /\.md$/iu.test(path) || /(^|\/)docs\//iu.test(path);

/** Whether the ticket is docs only: it says so, or every file it names is documentation. */
function isDocsOnly(ticket, body) {
  const text = `${ticket?.title ?? ''}\n${body}`;
  if (/\bdocs only\b/iu.test(text)) {
    return true;
  }
  const files = [...text.matchAll(/[\w./-]+\.[A-Za-z]{2,8}\b/gu)].map((m) => m[0].replace(/\\/gu, '/'));
  return files.length > 0 && files.every((f) => isDocPath(f));
}

/** The seam warning kind of a ticket, or null when it has a seam (or says `Tests: none`). */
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

/** The unit of a ticket that the pipeline does not have, or null. With no `units`, nothing is checked. */
function unknownUnit(ticket, body, units) {
  const unit = ticket?.unit || unitOf({ body });
  if (!units || !unit || Object.hasOwn(BUILTIN_PROFILES, unit)) {
    return null;
  }
  return units.some((u) => (u?.name ?? u) === unit) ? null : unit;
}

/** The lessons whose check a ticket fails, by the words of the lesson title. */
const LESSON_CHECKS = [
  [/test seam/iu, (failed) => failed.seam],
  [/too large|split/iu, (failed) => failed.large],
];

/**
 * The warnings of a draft ticket: a missing or empty test seam (or docs only), more than 6 acceptance items, a unit
 * that is not in the pipeline, and each applied lesson whose check the ticket also fails. Each kind appears once;
 * each lesson once. The unit is `ticket.unit`, else that of the `Unit:` line.
 * @param {{ title: string, body: string, model: string, unit?: string }} ticket
 * @param {{ id?: string, title: string, status: string }[]} lessons
 * @param {({ name: string } | string)[]} [units] the units of the pipeline
 * @returns {{ kind: 'no-seam'|'empty-seam'|'docs-only'|'too-large'|'unknown-unit'|'lesson', text: string,
 *   lesson?: string }[]}
 */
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

/**
 * The estimate of a draft: for each ticket, the mean cost and the mean rounds of the past tickets with the same
 * planned model, summed over the draft. A ticket with no past ticket of its model adds nothing. Null when no ticket
 * of the draft has past tickets.
 * @param {{ model: string }[]} tickets
 * @param {{ model: string, costUsd: number, rounds: number }[]} history one record per past ticket
 * @returns {{ costUsd: number, rounds: number } | null}
 */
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
