import { findingLine } from '../loop/findings.mjs';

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

export function earlierTask(findings, parts, index) {
  const mine = findings.filter((f) => {
    const at = parts.findIndex((files) => files.includes(f.file));
    return Math.max(at, 0) === index;
  });
  const files =
    parts.length === 1 ? `Changed since your last review:\n<files>\n${parts[0].join('\n')}\n</files>\n` : '';
  if (mine.length === 0) {
    return `${files}Your last review left no finding for you to check.\n`;
  }
  return `${files}Your findings of the last review. Check that each one is fixed, and report one that is not with the same file and problem:\n${mine.map(findingLine).join('\n')}\n`;
}

export function shotCommand(swarm, out) {
  return swarm?.shot ? swarm.shot.replaceAll('{out}', () => out) : null;
}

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
