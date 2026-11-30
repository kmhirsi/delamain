// What a FAIL round hands to the next one: who works, and the findings in their prompts.

/** The workers that fix finding `f`: its role, or every worker when the pipeline has no such worker. */
const fixers = (f, workers) => (workers.includes(f.role) ? [f.role] : workers);

/**
 * The roles that work the next round. `who` is the `back.who` of the pipeline: `all-workers`, or those the
 * findings name (every worker when there is no finding).
 */
export function routed(T, workers, who = 'roles-in-findings') {
  if (who === 'all-workers') {
    return workers;
  }
  const r = [...new Set(T.findings.flatMap((f) => fixers(f, workers)))];
  return r.length > 0 ? r : workers;
}

function findingLine(f, i) {
  const at = f.line ? `:${f.line}` : '';
  const acceptance = f.acceptance ? ` (acceptance: ${f.acceptance})` : '';
  const repeat = f.repeat ? ' [REPEATED: add a test that proves the fix]' : '';
  return `${i + 1}. ${f.file}${at} ${f.problem}${acceptance}${repeat}`;
}

/** The prompt text with the findings of the roles in `relaunch`, of the ticket's `workers`. */
export function findingsNote(T, relaunch, workers) {
  if (T.findings.length === 0) {
    return '';
  }
  const mine = T.findings.filter((f) => fixers(f, workers).some((role) => relaunch.includes(role)));
  const lines = mine.map((f, i) => findingLine(f, i));
  return `Reviewer findings to fix on your branch:\n${lines.join('\n')}\n`;
}

/**
 * The findings note of one `role` in `relaunch`. A finding for no worker of the pipeline sends every worker back:
 * then each one gets only the findings it fixes. Else all of them get the same note.
 */
export function roleNote(T, role, { relaunch, workers }) {
  const stray = T.findings.some((f) => !workers.includes(f.role));
  return findingsNote(T, stray ? [role] : relaunch, workers);
}

/** The finding, marked as `repeat` when the last round already had it. */
export function markRepeat(f, prev) {
  return { ...f, repeat: prev.has(`${f.file}|${f.problem}`) };
}
