import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

const COVERAGE_BANDS = [
  ['A', 0.9],
  ['B', 0.8],
  ['C', 0.7],
  ['D', 0.6],
];
const NODE_TEST = /(\bnode(?:\.exe)?\b[^&|;]*?\s--test)(?![\w-])/gu;
const TAIL = 400;

export const NO_COVERAGE = 'No coverage: it is measured on demand, not per HEAD';

const swarmFile = (root, name) => path.join(root, '.claude', 'swarm', name);

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function coverageGradeOf(coverage) {
  if (coverage === null) {
    return null;
  }
  return COVERAGE_BANDS.find(([, from]) => coverage >= from)?.[0] ?? 'F';
}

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

export function coverageCommand(dir) {
  let script;
  try {
    script = JSON.parse(readText(path.join(dir, 'package.json'))).scripts?.test;
  } catch {
    return null;
  }
  const command = String(script ?? '').replace(NODE_TEST, '$1 --experimental-test-coverage');
  return command.includes('--experimental-test-coverage') ? command : null;
}

const lineCount = (file) =>
  readText(file)
    .replace(/\r?\n$/u, '')
    .split('\n').length;

function repoGrade(dir, names, found) {
  let covered = 0;
  let relevant = 0;
  for (const name of names) {
    if (found.has(name)) {
      const lines = lineCount(path.join(dir, name));
      covered += found.get(name) * lines;
      relevant += lines;
    }
  }
  return coverageGradeOf(relevant > 0 ? Number((covered / relevant).toFixed(10)) : null);
}

const failed = (error) => ({ note: `Coverage run failed: ${String(error.message ?? error).slice(-TAIL)}` });

export async function runReport({ dir, command, run, names }) {
  try {
    const output = String(await run(command));
    const found = parseCoverage(output, dir);
    if (found.size === 0) {
      return failed(new Error(`it printed no coverage report: ${output.trim()}`));
    }
    const graded = names.length > 0 ? names : [...found.keys()];
    return { files: Object.fromEntries(found), grade: repoGrade(dir, graded, found), note: '' };
  } catch (error) {
    return failed(error);
  }
}

export function readCoverage(root) {
  try {
    return JSON.parse(readText(swarmFile(root, 'coverage.json')));
  } catch {
    return { sha: null, at: null, grade: null, files: {}, note: NO_COVERAGE };
  }
}

export function writeCoverage(root, store) {
  mkdirSync(path.dirname(swarmFile(root, 'coverage.json')), { recursive: true });
  writeFileSync(swarmFile(root, 'coverage.json'), JSON.stringify(store));
}

export function withCoverage(record, store, note) {
  const files = record.files.map((entry) => {
    const coverage = store.files[entry.file] ?? null;
    return { ...entry, coverage, coverageGrade: coverageGradeOf(coverage) };
  });
  return {
    ...record,
    coverageGrade: store.grade,
    ...(store.sha && { coverageSha: store.sha, coverageAt: store.at }),
    files,
    coverageNote: store.note,
    note: [note, store.note].filter(Boolean).join('; '),
  };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function claimCoverage(root) {
  const file = swarmFile(root, 'coverage.running');
  mkdirSync(path.dirname(file), { recursive: true });
  const claim = () => writeFileSync(file, String(process.pid), { flag: 'wx' });
  try {
    claim();
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error;
    }
    const pid = Number(readText(file));
    if (!pid || alive(pid)) {
      throw Object.assign(new Error('a coverage run is in progress'), { status: 409 });
    }
    rmSync(file, { force: true });
    claim();
  }
  return () => rmSync(file, { force: true });
}
