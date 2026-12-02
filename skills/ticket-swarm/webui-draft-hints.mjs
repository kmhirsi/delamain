// The hints of a Plan draft (SPEC 5.5): the warnings of a ticket and the estimate from similar past tickets.
// Both are pure. `webui-draft.mjs` re-exports them.

/** The lines under the heading `## name` of `body`, up to the next heading. */
function sectionOf(body, name) {
  const lines = String(body ?? '').split(/\r?\n/u);
  const title = `## ${name}`.toLowerCase();
  const start = lines.findIndex((l) => l.trim().toLowerCase() === title);
  if (start === -1) {
    return [];
  }
  const next = lines.findIndex((l, i) => i > start && /^#{1,6}\s/u.test(l.trim()));
  return lines.slice(start + 1, next === -1 ? undefined : next);
}

/** The warning of an applied lesson, by its title. A lesson of another kind adds none. */
const LESSON_WARNINGS = [
  [/test seam/iu, 'test seam is vague'],
  [/too large|split/iu, 'too large: split'],
];

/**
 * The warnings of a draft ticket: a missing test seam, more than 6 acceptance items, and the warning of each
 * applied lesson. Each warning appears once.
 * @param {{ title: string, body: string, model: string }} ticket
 * @param {{ title: string, status: string }[]} lessons
 * @returns {string[]}
 */
export function warnings(ticket, lessons = []) {
  const out = [];
  if (!sectionOf(ticket?.body, 'Test seam').some((l) => l.trim() !== '')) {
    out.push('test seam is vague');
  }
  const items = sectionOf(ticket?.body, 'Acceptance criteria').filter((l) => /^\s*[-*]\s*\[[ xX]\]/u.test(l));
  if (items.length > 6) {
    out.push('too large: split');
  }
  for (const lesson of lessons) {
    if (lesson?.status !== 'applied') {
      continue;
    }
    const hit = LESSON_WARNINGS.find(([re]) => re.test(lesson.title ?? ''));
    if (hit) {
      out.push(hit[1]);
    }
  }
  return [...new Set(out)];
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
