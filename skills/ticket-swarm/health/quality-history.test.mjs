// The quality record of each new HEAD of main: churn, hotspots and coverage. Git and `jscpd` run for real on a
// fixture repo; the gates and the coverage run are faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from './schedule.mjs';
import { execFile } from './index.mjs';

const GATES = ['npm run check', 'npm test'];
const DAY = 24 * 60 * 60e3;
const WAIT_MS = 30e3;
/** The relevant lines of each file in an lcov report: percentages with two decimals stay exact. */
const LINES = 10000;

const git = (cwd, args, env) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, ...env },
  });

function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/** Write `files` and commit them, `daysAgo` days in the past. */
function commit(root, files, daysAgo) {
  write(root, files);
  const date = new Date(Date.now() - daysAgo * DAY).toISOString();
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', `change ${daysAgo}`], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

/** A git repo on `main` with a board config, a `.gitignore` and the test script `script`. */
function repo(t, script = 'node --test') {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'quality-history-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 'a@example.com']);
  git(root, ['config', 'user.name', 'A']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  git(root, ['config', 'core.autocrlf', 'false']);
  git(root, ['config', 'core.hooksPath', '.no-hooks']);
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', swarm: { checks: GATES } };
  commit(
    root,
    {
      '.gitignore': '.claude/\n',
      'docs/agents/board.json': JSON.stringify(config),
      'package.json': JSON.stringify({ name: 'widget', type: 'module', scripts: { test: script } }),
    },
    300,
  );
  return root;
}

/** The reporters that a coverage command names, each with its destination. */
function reportersOf(words) {
  const values = (flag) =>
    words.flatMap((word, i) => {
      if (word === flag) {
        return [words[i + 1]];
      }
      return word.startsWith(`${flag}=`) ? [word.slice(flag.length + 1)] : [];
    });
  const names = values('--test-reporter');
  const targets = values('--test-reporter-destination');
  return (names.length > 0 ? names : ['tap']).map((name, i) => ({
    name,
    target: targets[i] ?? 'stdout',
  }));
}

/** An lcov report of `covered`, which maps a file to its covered percentage or `{ percent, lines }`. */
function lcov(covered) {
  return Object.entries(covered)
    .map(([file, value]) => {
      const { percent, lines = LINES } = typeof value === 'number' ? { percent: value } : value;
      const hit = Math.round((percent * lines) / 100);
      const data = Array.from({ length: lines }, (_, i) => `DA:${i + 1},${i < hit ? 1 : 0}`);
      return [`SF:${path.normalize(file)}`, ...data, `LH:${hit}`, `LF:${lines}`, 'end_of_record'].join('\n');
    })
    .join('\n');
}

/** The coverage table of Node, as its tap (`#`) and spec (`ℹ`) reporters print it. */
function table(covered, mark) {
  const entries = Object.entries(covered).map(([file, value]) => ({
    parts: file.split('/'),
    percent: typeof value === 'number' ? value : value.percent,
    lines: typeof value === 'number' ? LINES : value.lines,
  }));
  const row = (name, percent, other = '100.00') => `${mark} ${name.padEnd(24)} | ${percent} | ${other} | ${other} | `;
  const rows = [];
  let open = [];
  for (const { parts, percent } of entries.toSorted((a, b) => a.parts.join('/').localeCompare(b.parts.join('/')))) {
    const dirs = parts.slice(0, -1);
    for (const [depth, dir] of dirs.entries()) {
      if (open[depth] !== dir) {
        rows.push(row(`${' '.repeat(depth)}${dir}`, '      ', '      '));
        open = dirs.slice(0, depth + 1);
      }
    }
    rows.push(row(`${' '.repeat(dirs.length)}${parts.at(-1)}`, percent.toFixed(2).padStart(6)));
  }
  const total = entries.reduce((sum, e) => sum + e.lines, 0);
  const all = entries.reduce((sum, e) => sum + e.percent * e.lines, 0) / total;
  const rule = `${mark} ${'-'.repeat(60)}`;
  return [
    `${mark} tests 1`,
    `${mark} pass 1`,
    `${mark} start of coverage report`,
    rule,
    `${mark} file | line % | branch % | funcs % | uncovered lines`,
    rule,
    ...rows,
    rule,
    row('all files', all.toFixed(2)),
    rule,
    `${mark} end of coverage report`,
    '',
  ].join('\n');
}

/** Answer a coverage command as Node does: each reporter goes to stdout or to its destination file. */
function coverageRun(words, cwd, covered) {
  const formats = {
    lcov: () => lcov(covered),
    tap: () => table(covered, '#'),
    spec: () => table(covered, 'ℹ'),
  };
  let stdout = '';
  for (const { name, target } of reportersOf(words)) {
    const text = formats[name]?.() ?? '';
    if (target === 'stdout' || target === 'stderr') {
      stdout += `${text}\n`;
    } else {
      const file = path.resolve(cwd, target);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${text}\n`);
    }
  }
  return stdout;
}

/**
 * The fake `exec` and lock. `covered` is what the coverage run reports; with `broken` it fails. `runs` holds each
 * coverage run with its directory and the lock depth.
 */
function fakeWorld(changes = {}) {
  const world = { covered: {}, broken: false, held: 0, runs: [], ...changes };
  world.exec = (command, args, options = {}) => {
    const list = Array.isArray(args) ? args : [];
    const line = [command, ...list].join(' ');
    const env = options.env?.NODE_OPTIONS ?? '';
    if (`${line} ${env}`.includes('--experimental-test-coverage')) {
      const cwd = options.cwd ?? process.cwd();
      world.runs.push({ cwd, held: world.held });
      if (world.broken) {
        const error = Object.assign(new Error('coverage run exploded'), {
          code: 1,
          status: 1,
          stderr: 'exploded',
        });
        return options.async ? Promise.reject(error) : raise(error);
      }
      const words = [...line.split(/\s+/u), ...env.split(/\s+/u)].map((w) => w.replaceAll(/["']/gu, ''));
      const out = coverageRun(words, cwd, world.covered);
      return options.async ? Promise.resolve(out) : out;
    }
    if (GATES.some((gate) => line.includes(gate))) {
      return Promise.resolve('# tests 1\n# pass 1\n');
    }
    if (/^git(?:\.exe)?$/u.test(command) || command === process.execPath) {
      const { async: _beside, ...rest } = options;
      return execFile(command, list, rest);
    }
    return '';
  };
  world.lock = async (_name, run) => {
    world.held += 1;
    try {
      return await run();
    } finally {
      world.held -= 1;
    }
  };
  return world;
}

function raise(error) {
  throw error;
}

const schedule = (root, world) => scheduleChecks({ root, exec: world.exec, lock: world.lock });

const historyOf = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

function records(root) {
  const file = historyOf(root);
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

/** Tick, then wait until the history has `count` records and the lock is free. */
async function runUntil(checks, root, world, count = 1) {
  const end = Date.now() + WAIT_MS;
  checks.tick();
  const poll = async () => {
    if (records(root).length >= count && world.held === 0) {
      return records(root);
    }
    assert.ok(Date.now() < end, `no record ${count} in ${historyOf(root)}`);
    await sleep(50);
    return poll();
  };
  return poll();
}

/** The record of one run on a repo with `files`. */
async function recordOf(t, files, changes, script) {
  const root = repo(t, script);
  commit(root, files, 1);
  const world = fakeWorld(changes);
  const [record] = await runUntil(schedule(root, world), root, world);
  return { root, world, record };
}

function fileOf(record, name) {
  const row = record.files.find((f) => f.file.replaceAll('\\', '/') === name);
  assert.ok(row, `no file ${name}: ${record.files.map((f) => f.file).join(', ')}`);
  return row;
}

/** A coverage value as a percentage; the record may hold a percentage or a share of 1. */
const percent = (value) => {
  assert.equal(typeof value, 'number', `coverage ${JSON.stringify(value)}`);
  return value <= 1 ? value * 100 : value;
};

/** A module with `issues` functions of 6 parameters, each one issue. */
const source = (issues, version = 0) =>
  [
    ...Array.from({ length: issues }, (_, i) => `export function f${i}_${issues}(a, b, c, d, e, f) {\n  return a;\n}`),
    `export const version = ${version};`,
    '',
  ].join('\n');

test('a fixture history gives the churn and the hotspot of each file', async (t) => {
  const root = repo(t);
  // Older than 90 days: not part of the churn.
  commit(root, { 'src/hot.js': source(1, 1), 'src/old.js': source(1, 1) }, 200);
  commit(root, { 'src/hot.js': source(1, 2) }, 120);
  commit(root, { 'src/hot.js': source(1, 3), 'src/two.js': source(2, 1), 'src/clean.js': source(0, 1) }, 60);
  commit(root, { 'src/hot.js': source(1, 4), 'src/clean.js': source(0, 2) }, 30);
  commit(root, { 'src/hot.js': source(1, 5) }, 2);
  const world = fakeWorld();
  const [record] = await runUntil(schedule(root, world), root, world);

  const expected = {
    'src/hot.js': [3, 90],
    'src/two.js': [1, 60],
    'src/clean.js': [2, 0],
    'src/old.js': [0, 0],
  };
  for (const [name, [churn, hotspot]] of Object.entries(expected)) {
    const row = fileOf(record, name);
    assert.equal(row.churn, churn, `churn of ${name}`);
    assert.equal(row.hotspot, hotspot, `hotspot of ${name}`);
  }
});

test('the record has the HEAD, the time, the grades and the issues of each file', async (t) => {
  const before = Date.now();
  const { root, record } = await recordOf(t, { 'src/a.js': source(1) }, { covered: { 'src/a.js': 95 } });
  assert.equal(record.sha, git(root, ['rev-parse', 'main']).trim());
  const at = new Date(record.at).getTime();
  assert.ok(at >= before - 1000 && at <= Date.now() + 1000, `at ${record.at}`);
  assert.match(record.grade, /^[A-F]$/u);
  assert.equal(typeof record.ratio, 'number');
  assert.equal(record.coverageGrade, 'A');
  const row = fileOf(record, 'src/a.js');
  assert.match(row.grade, /^[A-F]$/u);
  assert.equal(row.issues.length, 1);
});

test('coverage maps to each file, with the grade at each band edge', async (t) => {
  const edges = [
    [90, 'A'],
    [89.99, 'B'],
    [80, 'B'],
    [79.99, 'C'],
    [70, 'C'],
    [69.99, 'D'],
    [60, 'D'],
    [59.99, 'F'],
  ].map(([value, grade], i) => ({ name: `src/deep/f${i}.js`, value, grade }));
  const files = Object.fromEntries(edges.map((e, i) => [e.name, `export const v${i} = ${i};\n`]));
  const covered = Object.fromEntries(edges.map((e) => [e.name, e.value]));
  const { record } = await recordOf(t, files, { covered });
  for (const { name, value, grade } of edges) {
    const row = fileOf(record, name);
    assert.ok(Math.abs(percent(row.coverage) - value) < 0.001, `${name}: coverage ${row.coverage}, not ${value} %`);
    assert.equal(row.coverageGrade, grade, `${name} at ${value} %`);
  }
});

/** A module of `lines` lines: Node counts each of them as relevant. */
const filled = (name, lines) => `export const ${name} = 1;\n${'//\n'.repeat(lines - 1)}`;

test('the repo coverage grade is covered lines over relevant lines, not a mean of the files', async (t) => {
  // 855 of 1000 lines: B. The mean of the two files is 47.5 %: F.
  const covered = {
    'src/big.js': { percent: 95, lines: 900 },
    'src/small.js': { percent: 0, lines: 100 },
  };
  const files = { 'src/big.js': filled('big', 900), 'src/small.js': filled('small', 100) };
  const { record } = await recordOf(t, files, { covered });
  assert.equal(record.coverageGrade, 'B');
});

test('another test runner gives null coverage and a note, with no coverage run', async (t) => {
  const { world, record } = await recordOf(t, { 'src/a.js': source(1) }, {}, 'vitest run');
  assert.deepEqual(world.runs, []);
  assert.equal(record.coverageGrade, null);
  assert.equal(fileOf(record, 'src/a.js').coverage, null);
  assert.match(String(record.note), /coverage|node --test/iu);
  assert.match(record.grade, /^[A-F]$/u);
});

test('a coverage run that fails still writes the record, with a note', async (t) => {
  const { world, record } = await recordOf(t, { 'src/a.js': source(1) }, { broken: true });
  assert.equal(world.runs.length, 1);
  assert.equal(record.coverageGrade, null);
  assert.equal(fileOf(record, 'src/a.js').coverage, null);
  assert.equal(fileOf(record, 'src/a.js').churn, 1);
  assert.match(String(record.note), /coverage|exploded/iu);
});

test('the coverage run is in the gates worktree, under the swarm lock', async (t) => {
  const { root, world } = await recordOf(t, { 'src/a.js': source(0) }, { covered: { 'src/a.js': 100 } });
  assert.equal(world.runs.length, 1);
  const [run] = world.runs;
  assert.equal(path.resolve(run.cwd), path.join(root, '.claude', 'worktrees', 'health-gates'));
  assert.ok(run.held > 0, 'the lock was not held');
});

test('one run for each HEAD of main: a second tick does not run, a new HEAD appends', async (t) => {
  const root = repo(t);
  commit(root, { 'src/a.js': source(0, 1) }, 5);
  const world = fakeWorld({ covered: { 'src/a.js': 100 } });
  const checks = schedule(root, world);
  const [first] = await runUntil(checks, root, world);

  checks.tick();
  await sleep(1500);
  assert.equal(world.runs.length, 1);
  assert.equal(records(root).length, 1);

  commit(root, { 'src/a.js': source(0, 2) }, 1);
  const both = await runUntil(checks, root, world, 2);
  assert.equal(both.length, 2);
  assert.deepEqual(both[0], first);
  assert.equal(both[1].sha, git(root, ['rev-parse', 'main']).trim());
  assert.equal(fileOf(both[1], 'src/a.js').churn, 2);
});
