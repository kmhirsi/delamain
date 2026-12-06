// What a FAIL round hands to the next one: who works, and the findings in their prompts.

/** The workers that fix finding `f`: its role, or every worker when the pipeline has no such worker. */
const fixers = (f, workers) => (workers.includes(f.role) ? [f.role] : workers);

/**
 * The roles that work the next round. `back` is the `back` of the check stage that failed, else of the pipeline:
 * its `who` is `all-workers`, a list of worker roles, or `roles-in-findings`: those the findings name (every
 * worker when there is no finding).
 */
export function routed(findings, workers, back) {
  const who = (typeof back === 'string' ? back : back?.who) ?? 'roles-in-findings';
  if (who === 'all-workers') {
    return workers;
  }
  if (Array.isArray(who)) {
    const r = workers.filter((role) => who.includes(role));
    return r.length > 0 ? r : workers;
  }
  const r = [...new Set((findings ?? []).flatMap((f) => fixers(f, workers)))];
  return r.length > 0 ? r : workers;
}

function findingLine(f, i) {
  const at = f.line ? `:${f.line}` : '';
  const acceptance = f.acceptance ? ` (acceptance: ${f.acceptance})` : '';
  const repeat = f.repeat ? ' [REPEATED: add a test that proves the fix]' : '';
  return `${i + 1}. ${f.file}${at} ${f.problem}${acceptance}${repeat}`;
}

/** The prompt text with the findings of the roles in `relaunch`, of the ticket's `workers`. */
export function findingsNote(T, relaunch, workers, also = () => false) {
  if (T.findings.length === 0) {
    return '';
  }
  const mine = T.findings.filter((f) => also(f) || fixers(f, workers).some((role) => relaunch.includes(role)));
  const lines = mine.map((f, i) => findingLine(f, i));
  return `Reviewer findings to fix on your branch:\n${lines.join('\n')}\n`;
}

/**
 * The findings note of one `role` in `relaunch`. A finding for no worker of the pipeline sends every worker back:
 * then each one gets only the findings it fixes. Else all of them get the same note. A finding whose fixers do
 * not work this round (a stage `back.who` list left them out) goes to each role that works.
 */
export function roleNote(T, role, { relaunch, workers }) {
  const stray = T.findings.some((f) => !workers.includes(f.role));
  const orphan = (f) => !fixers(f, workers).some((r) => relaunch.includes(r));
  return findingsNote(T, stray ? [role] : relaunch, workers, orphan);
}

/** The finding, marked as `repeat` when the last round already had it. */
export function markRepeat(f, prev) {
  return { ...f, repeat: prev.has(`${f.file}|${f.problem}`) };
}
