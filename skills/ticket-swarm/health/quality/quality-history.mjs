import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { architectureCounts, issuesIn } from '../architecture/architecture-findings.mjs';
import { recordArchitecture } from '../architecture/architecture.mjs';
import {
  NO_COVERAGE,
  claimCoverage,
  coverageCommand,
  readCoverage,
  runReport,
  withCoverage,
  writeCoverage,
} from './coverage.mjs';
import { qualityOf } from './quality.mjs';

const CHURN_DAYS = 90;

const historyOf = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

export function lastQualityRecord(root) {
  try {
    return JSON.parse(readText(historyOf(root)).trimEnd().split('\n').pop());
  } catch {
    return null;
  }
}

export function recordsAt(root, { sha, head }) {
  const record = lastQualityRecord(root);
  return record && (record.sha === sha || (record.head ?? record.sha) === (head ?? sha)) ? [record] : [];
}

function recorded(root, sha) {
  const last = lastQualityRecord(root);
  return last?.sha === sha && !last.coverageOnly;
}

function append(root, record) {
  const file = historyOf(root);
  mkdirSync(path.dirname(file), { recursive: true });
  const last = lastQualityRecord(root);
  if (record.head && last?.head === record.head) {
    const kept = readText(file).trimEnd().split('\n').slice(0, -1);
    writeFileSync(file, [...kept, JSON.stringify(record)].map((line) => `${line}\n`).join(''));
    return;
  }
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}

function churnOf(dir, sha, exec) {
  const args = ['-C', dir, '-c', 'core.quotepath=off', 'log', `--since=${CHURN_DAYS}.days`];
  args.push('--no-renames', '--name-only', '--format=', sha);
  const churn = new Map();
  for (const line of String(exec('git', args, { maxBuffer: 64 << 20 }) ?? '').split(/\r?\n/u)) {
    const file = line.trim();
    if (file) {
      churn.set(file, (churn.get(file) ?? 0) + 1);
    }
  }
  return churn;
}

async function filesAt(root, sha, exec) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'delamain-quality-'));
  try {
    await exec('git', ['-C', root, `--work-tree=${dir}`, 'restore', `--source=${sha}`, '--worktree', '--', ':/'], {
      async: true,
    });
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return dir;
}

function joined(graded, churn) {
  return graded.map((entry) => {
    const commits = churn.get(entry.file) ?? 0;
    return { ...entry, churn: commits, hotspot: commits * entry.minutes };
  });
}

async function countsAt(read) {
  try {
    return architectureCounts(await recordArchitecture(read));
  } catch (error) {
    process.stderr.write(
      `architecture record at ${(read.checkout?.stamp ?? read.sha).slice(0, 8)}: ${error.message}\n`,
    );
    return architectureCounts({});
  }
}

export async function recordQuality({ root, sha: commit, exec, now, dir: asked, checkout = null, counts = null }) {
  const sha = checkout?.stamp ?? commit;
  const given = checkout ? root : asked;
  const architecture = counts ?? (await countsAt({ root, sha: commit, exec, checkout }));
  if (recorded(root, sha)) {
    return;
  }
  const notes = [];
  let quality = { grade: null, ratio: null, files: [], note: '' };
  let dir = given;
  try {
    dir ??= await filesAt(root, sha, exec);
    quality = await qualityOf(dir, { exec });
  } catch (error) {
    notes.push(`No grades: ${error.message}`);
  } finally {
    if (dir && dir !== given) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
  let churn = new Map();
  try {
    churn = checkout && !checkout.head ? churn : churnOf(root, checkout ? checkout.head : sha, exec);
  } catch (error) {
    notes.push(`No churn: ${error.message}`);
  }
  const files = joined(quality.files, churn);
  const record = {
    sha,
    ...(checkout && { head: checkout.head }),
    at: new Date(now()).toISOString(),
    grade: quality.grade,
    ratio: quality.ratio,
    files,
    architecture: { ...architecture, issues: issuesIn(files) },
  };
  const note = [quality.note, ...notes].filter(Boolean).join('; ');
  append(root, withCoverage(record, readCoverage(root), note));
}

function gradeNote({ note = '', coverageNote = NO_COVERAGE }) {
  const cut = coverageNote && note.endsWith(coverageNote) ? note.slice(0, -coverageNote.length) : note;
  return cut.replace(/; $/u, '');
}

function coverageOnly(sha, at, store) {
  const files = Object.keys(store.files).map((file) => ({ file, grade: null, issues: [], minutes: 0, churn: 0 }));
  return { sha, at, grade: null, ratio: null, files, coverageOnly: true };
}

async function measured({ root, dir, sha, run, lock, now }) {
  const previous = readCoverage(root);
  const command = coverageCommand(dir);
  if (!command) {
    return { ...previous, note: 'No coverage: the test script does not use node --test' };
  }
  const names = (lastQualityRecord(root)?.files ?? []).map((entry) => entry.file);
  const report = await lock('gates', () => runReport({ dir, command, run, names }));
  return report.files ? { ...report, sha, at: new Date(now()).toISOString() } : { ...previous, note: report.note };
}

export async function measureCoverage({ prepare, ...opts }) {
  const { root, sha, now } = opts;
  const release = claimCoverage(root);
  try {
    await prepare?.();
    const store = await measured(opts);
    writeCoverage(root, store);
    const last = lastQualityRecord(root) ?? coverageOnly(sha, new Date(now()).toISOString(), store);
    const record = withCoverage(last, store, gradeNote(last));
    append(root, record);
    return record;
  } finally {
    release();
  }
}
