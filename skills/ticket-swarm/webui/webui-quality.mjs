// The code quality history for the page: the records of `.claude/swarm/quality.jsonl`, one per main HEAD, the oldest
// first. Only the last one keeps its note and its worst files, so the model stays small.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { worstFiles } from './v2/health-quality.mjs';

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
  const records = [...bySha.values()];
  // `architecture` holds the counts of a HEAD; an older line has none and gets no key.
  const points = records.map(({ sha, at, grade, ratio, coverageGrade, architecture }) => ({
    sha,
    at,
    grade,
    ratio,
    coverageGrade,
    ...(architecture ? { architecture } : {}),
  }));
  const last = records.at(-1);
  if (last) {
    Object.assign(points.at(-1), { note: last.note, files: worstFiles(last.files) });
  }
  return points;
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
