// The code quality history of main: one record per HEAD in `.claude/swarm/quality.jsonl`, with the grades of
// `qualityOf`, the churn and hotspot score of each file and its line coverage from `node --test`.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { architectureCounts } from './architecture-findings.mjs';
import { recordArchitecture } from './architecture.mjs';
import { qualityOf } from './quality.mjs';

const CHURN_DAYS = 90;
const COVERAGE_BANDS = [
  ['A', 0.9],
  ['B', 0.8],
  ['C', 0.7],
  ['D', 0.6],
];
/** A `node ... --test` call in a test script; `--test-only` and the like are other flags. */
const NODE_TEST = /(\bnode(?:\.exe)?\b[^&|;]*?\s--test)(?![\w-])/gu;
/** The end of a failed coverage run that the note holds. */
const TAIL = 400;

const historyOf = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

/** The letter of a line coverage ratio; null with no coverage. */
function coverageGradeOf(coverage) {
  if (coverage === null) {
    return null;
  }
  return COVERAGE_BANDS.find(([, from]) => coverage >= from)?.[0] ?? 'F';
}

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

/** Whether the last record of the history is of `sha`, so a restart does not run that HEAD again. */
function recorded(root, sha) {
  const last = readText(historyOf(root)).trimEnd().split('\n').pop();
  try {
    return JSON.parse(last).sha === sha;
  } catch {
    return false;
  }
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
 * The line coverage (0 to 1) of each file in the coverage report of `node --test`, in the tap or the spec
 * reporter. Newer Node prints a tree: a directory row has no numbers, and each level is one space deeper.
 */
function parseCoverage(output, dir) {
  const found = new Map();
  const parents = [];
  let inside = false;
  for (const line of stripVTControlCharacters(output).split(/\r?\n/u)) {
    const text = /^(?:#|ℹ) (?<text>.*)$/u.exec(line)?.groups.text;
    if (text === undefined) {
      continue;
    }
    if (/^(?:start|end) of coverage report/u.test(text)) {
      inside = text.startsWith('start');
      parents.length = 0;
      continue;
    }
    const cells = text.split('|');
    const name = cells[0].trim();
    if (!inside || cells.length < 4 || name === 'file' || name === 'all files') {
      continue;
    }
    const depth = cells[0].length - cells[0].trimStart().length;
    parents.length = Math.min(parents.length, depth);
    const percent = cells[1].trim();
    if (percent === '') {
      parents[depth] = name;
      continue;
    }
    const full = [...parents, name].filter(Boolean).join('/').replaceAll('\\', '/');
    const file = path.isAbsolute(full) ? path.relative(dir, full).replaceAll('\\', '/') : full;
    found.set(file, Number(percent) / 100);
  }
  return found;
}

/** The test script of the repo with the coverage flag; null when it does not use `node --test`. */
function coverageCommand(dir) {
  let script;
  try {
    script = JSON.parse(readText(path.join(dir, 'package.json'))).scripts?.test;
  } catch {
    return null;
  }
  const command = String(script ?? '').replace(NODE_TEST, '$1 --experimental-test-coverage');
  return command.includes('--experimental-test-coverage') ? command : null;
}

const noCoverage = (note) => ({ files: new Map(), note: `No coverage: ${note}` });

/** The coverage of each file, and a note when there is none. */
async function coverageOf(dir, run) {
  const command = coverageCommand(dir);
  if (!command) {
    return noCoverage('the test script does not use node --test');
  }
  try {
    const files = parseCoverage(String(await run(command)), dir);
    return files.size > 0 ? { files, note: '' } : noCoverage('the run printed no coverage report');
  } catch (error) {
    return noCoverage(`the coverage run failed: ${String(error.message ?? error).slice(-TAIL)}`);
  }
}

/** The number of lines Node counts for the coverage of a file. */
const lineCount = (file) =>
  readText(file)
    .replace(/\r?\n$/u, '')
    .split('\n').length;

/** The graded files with churn, hotspot and coverage, and the coverage of the repo: covered over relevant lines. */
function joined(dir, graded, churn, coverage) {
  let covered = 0;
  let relevant = 0;
  const files = graded.map((entry) => {
    const commits = churn.get(entry.file) ?? 0;
    const ratio = coverage.get(entry.file) ?? null;
    if (ratio !== null) {
      const lines = lineCount(path.join(dir, entry.file));
      covered += ratio * lines;
      relevant += lines;
    }
    const hotspot = commits * entry.minutes;
    return { ...entry, churn: commits, hotspot, coverage: ratio, coverageGrade: coverageGradeOf(ratio) };
  });
  // The rounding keeps a ratio on a band edge from falling below it by a float error.
  const total = relevant > 0 ? Number((covered / relevant).toFixed(10)) : null;
  return { files, coverageGrade: coverageGradeOf(total) };
}

/**
 * Appends the quality record of main at `sha` to the history of `root`, once per HEAD, and writes the architecture
 * record of that HEAD. `dir` is a checkout of `sha`, and `run` runs a shell line in it. A part that fails is left
 * out and named in the note of the record; a failed architecture record changes nothing in the quality record.
 * @param {{ root: string, dir: string, sha: string, exec: import('./index.mjs').Exec,
 *   run: (line: string) => Promise<string>, now: () => number }} opts
 */
export async function recordQuality({ root, dir, sha, exec, run, now }) {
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
  try {
    quality = await qualityOf(dir, { exec });
  } catch (error) {
    notes.push(`No grades: ${error.message}`);
  }
  let churn = new Map();
  try {
    churn = churnOf(dir, sha, exec);
  } catch (error) {
    notes.push(`No churn: ${error.message}`);
  }
  const coverage = await coverageOf(dir, run);
  const { files, coverageGrade } = joined(dir, quality.files, churn, coverage.files);
  const record = {
    sha,
    at: new Date(now()).toISOString(),
    grade: quality.grade,
    ratio: quality.ratio,
    coverageGrade,
    files,
    architecture: architectureCounts(snapshot ?? {}, { files }),
    note: [quality.note, ...notes, coverage.note].filter(Boolean).join('; '),
  };
  const file = historyOf(root);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}
