import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

function issuesOf(record) {
  return (
    record?.issues ??
    record?.architecture?.issues ??
    record?.files?.reduce((sum, file) => sum + (file.issues?.length ?? 0), 0) ??
    null
  );
}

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
      const key = record.head ?? record.sha;
      bySha.delete(key);
      bySha.set(key, record);
    }
  }
  return [...bySha.values()].map((record) => {
    const { sha, head, at, grade, ratio, coverageGrade, coverageSha, coverageAt, coverageNote, architecture } = record;
    const point = {
      sha,
      at,
      grade,
      ratio,
      coverageGrade,
      issues: issuesOf(record),
    };
    return Object.assign(
      point,
      head && { head },
      coverageSha && { coverageSha, coverageAt },
      coverageNote && { coverageNote },
      architecture && { architecture },
    );
  });
}

export function qualityRecords(root) {
  const file = path.join(root, '.claude', 'swarm', 'quality.jsonl');
  try {
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat) {
      return [];
    }
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (cache.get(file)?.stamp !== stamp) {
      cache.set(file, { stamp, records: parse(readFileSync(file, 'utf8')) });
    }
  } catch {
    return cache.get(file)?.records ?? [];
  }
  return cache.get(file).records;
}
