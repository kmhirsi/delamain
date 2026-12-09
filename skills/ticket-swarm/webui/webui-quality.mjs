// The code quality history for the page: the records of `.claude/swarm/quality.jsonl`, one per main HEAD, the oldest
// first, each with its count of issues and without its files, so the model stays small.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** The issues of a quality record: its count, or the sum over its files; null when it says neither. */
function issuesOf(record) {
  return (
    record?.issues ??
    record?.architecture?.issues ??
    record?.files?.reduce((sum, file) => sum + (file.issues?.length ?? 0), 0) ??
    null
  );
}

/** The last read of each history file, with the stamp of the file then. */
const cache = new Map();

function recordOf(line) {
  try {
    const record = JSON.parse(line);
    return typeof record?.sha === 'string' ? record : null;
  } catch {
    return null;
  }
}

function parse(text) {
  const bySha = new Map();
  for (const record of text.split('\n').map((line) => recordOf(line))) {
    if (record) {
      // The later record of a HEAD takes its place in the order too.
      bySha.delete(record.sha);
      bySha.set(record.sha, record);
    }
  }
  // `architecture` holds the counts of a HEAD; an older line has none and gets no key.
  return [...bySha.values()].map((record) => {
    const { sha, at, grade, ratio, coverageGrade, coverageSha, coverageAt, coverageNote, architecture } = record;
    const point = {
      sha,
      at,
      grade,
      ratio,
      coverageGrade,
      issues: issuesOf(record),
    };
    // Only a measured or noted coverage gets a key.
    return Object.assign(
      point,
      coverageSha && { coverageSha, coverageAt },
      coverageNote && { coverageNote },
      architecture && { architecture },
    );
  });
}

/** The quality records of the repo `root`; none with no history. */
export function qualityRecords(root) {
  const file = path.join(root, '.claude', 'swarm', 'quality.jsonl');
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return [];
  }
  const stamp = `${stat.mtimeMs}:${stat.size}`;
  if (cache.get(file)?.stamp !== stamp) {
    cache.set(file, { stamp, records: parse(readFileSync(file, 'utf8')) });
  }
  return cache.get(file).records;
}
