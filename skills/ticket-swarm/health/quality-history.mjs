// The code quality history of main: one record per HEAD in `.claude/swarm/quality.jsonl`, with the grades of
// `qualityOf`, the churn and hotspot score of each file and the architecture counts of that HEAD. It reads the files
// in git and the git log only: it runs no test, takes no lock and has no coverage, which is measured on demand.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { architectureCounts } from './architecture-findings.mjs';
import { recordArchitecture } from './architecture.mjs';
import { qualityOf } from './quality.mjs';

const CHURN_DAYS = 90;
/** Why a record has no coverage: the health monitor runs no test. */
const NO_COVERAGE = 'No coverage: it is measured on demand, not per HEAD';

const historyOf = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The last record of the quality history of `root`; null with none. */
export function lastQualityRecord(root) {
  try {
    return JSON.parse(readText(historyOf(root)).trimEnd().split('\n').pop());
  } catch {
    return null;
  }
}

/** Whether the last record of the history is of `sha`, so a restart does not record that HEAD again. */
function recorded(root, sha) {
  return lastQualityRecord(root)?.sha === sha;
}

/** The number of commits of each file in the last 90 days up to `sha`. */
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

/**
 * The files in git at `sha`, written to a new temporary folder that is no worktree: the index and the checkout of
 * `root` do not change, and no hook runs. The caller removes the folder.
 */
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

/** The graded files with churn and hotspot; coverage is null. */
function joined(graded, churn) {
  return graded.map((entry) => {
    const commits = churn.get(entry.file) ?? 0;
    return { ...entry, churn: commits, hotspot: commits * entry.minutes, coverage: null, coverageGrade: null };
  });
}

/**
 * Appends the quality record of main at `sha` to the history of `root`, once per HEAD, and writes the architecture
 * record of that HEAD. `dir` is a checkout of `sha`; with none, the files in git at `sha` are written to a temporary
 * folder for the grades. A part that fails is left out and named in the note of the record; a failed architecture
 * record changes nothing in the quality record.
 * @param {{ root: string, sha: string, exec: import('./index.mjs').Exec, now: () => number, dir?: string }} opts
 */
export async function recordQuality({ root, sha, exec, now, dir: given }) {
  let snapshot = null;
  try {
    snapshot = await recordArchitecture({ root, sha, exec });
  } catch (error) {
    process.stderr.write(`architecture record at ${sha.slice(0, 8)}: ${error.message}
`);
  }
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
    churn = churnOf(root, sha, exec);
  } catch (error) {
    notes.push(`No churn: ${error.message}`);
  }
  const files = joined(quality.files, churn);
  const record = {
    sha,
    at: new Date(now()).toISOString(),
    grade: quality.grade,
    ratio: quality.ratio,
    coverageGrade: null,
    files,
    architecture: architectureCounts(snapshot ?? {}, { files }),
    note: [quality.note, ...notes, NO_COVERAGE].filter(Boolean).join('; '),
  };
  const file = historyOf(root);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}
