// A diff that is too big for one reviewer is split into parts, one reviewer per part.

/**
 * Group the files of `git diff --numstat` output into parts of at most `maxLines` changed lines, in path
 * order. A file bigger than `maxLines` is a part of its own. A binary file counts as no lines.
 */
export function reviewParts(numstat, maxLines) {
  const parts = [];
  let size = 0;
  for (const row of numstat.split('\n').filter(Boolean)) {
    const [added, removed, file] = row.split('\t');
    const lines = (Number(added) || 0) + (Number(removed) || 0);
    if (parts.length === 0 || size + lines > maxLines) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1).push(file);
    size += lines;
  }
  return parts;
}

/** The text added to the reviewer task of part `index`. One part adds nothing. */
export function partTask(parts, index) {
  if (parts.length < 2) {
    return '';
  }
  const checks =
    index === 0
      ? "You also run the ticket's other checks."
      : "This replaces any order to run checks: part 1 runs the ticket's checks, you do not.";
  return `The diff is split into ${parts.length} parts, one reviewer each. You are part ${index + 1}: review only the files below (read others only to understand them). Report an acceptance item as unmet only when your files show it. ${checks}\n<files>\n${parts[index].join('\n')}\n</files>\n`;
}

/** The `swarm.shot` command with `{out}` filled in; null when the repo has none. */
export function shotCommand(swarm, out) {
  return swarm?.shot ? swarm.shot.replaceAll('{out}', () => out) : null;
}

/** One verdict from the verdicts of every part: a FAIL in any part fails the review, a blocked one blocks it. */
export function mergeReviews(reviews) {
  const blocked = reviews.filter((r) => r.verdict === 'FAIL' && r.kind === 'blocked');
  const reason = blocked
    .map((r) => r.reason)
    .filter(Boolean)
    .join('; ');
  return {
    ...(blocked.length > 0 && { kind: 'blocked', reason }),
    verdict: reviews.every((r) => r.verdict === 'PASS') ? 'PASS' : 'FAIL',
    findings: reviews.flatMap((r) => r.findings ?? []),
    commands: reviews.flatMap((r) => r.commands ?? []),
    ...(reviews.some((r) => r.unfinished) && { unfinished: true }),
    ...(reviews.some((r) => r.skipped?.length) && { skipped: reviews.flatMap((r) => r.skipped ?? []) }),
  };
}
