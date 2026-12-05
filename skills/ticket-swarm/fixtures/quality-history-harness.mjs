// The fixture repos and the fake exec and lock of the quality-history end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from '../health/schedule.mjs';
import { execFile } from '../health/index.mjs';

export const GATES = ['npm run check', 'npm test'];
export const DAY = 24 * 60 * 60e3;
export const WAIT_MS = 30e3;
/** The relevant lines of each file in an lcov report: percentages with two decimals stay exact. */
export const LINES = 10000;

export const git = (cwd, args, env) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, ...env },
  });

export function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/** Write `files` and commit them, `daysAgo` days in the past. */
export function commit(root, files, daysAgo) {
  write(root, files);
  const date = new Date(Date.now() - daysAgo * DAY).toISOString();
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', `change ${daysAgo}`], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

/** A git repo on `main` with a board config, a `.gitignore` and the test script `script`. */
export function repo(t, script = 'node --test') {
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
export function reportersOf(words) {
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
export function lcov(covered) {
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
export function table(covered, mark) {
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
export function coverageRun(words, cwd, covered) {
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
export function fakeWorld(changes = {}) {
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

export function raise(error) {
  throw error;
}

export const schedule = (root, world) => scheduleChecks({ root, exec: world.exec, lock: world.lock });

export const historyOf = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

export function records(root) {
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
export async function runUntil(checks, root, world, count = 1) {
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
export async function recordOf(t, files, changes, script) {
  const root = repo(t, script);
  commit(root, files, 1);
  const world = fakeWorld(changes);
  const [record] = await runUntil(schedule(root, world), root, world);
  return { root, world, record };
}

export function fileOf(record, name) {
  const row = record.files.find((f) => f.file.replaceAll('\\', '/') === name);
  assert.ok(row, `no file ${name}: ${record.files.map((f) => f.file).join(', ')}`);
  return row;
}

/** A coverage value as a percentage; the record may hold a percentage or a share of 1. */
export const percent = (value) => {
  assert.equal(typeof value, 'number', `coverage ${JSON.stringify(value)}`);
  return value <= 1 ? value * 100 : value;
};

/** A module with `issues` functions of 6 parameters, each one issue. */
export const source = (issues, version = 0) =>
  [
    ...Array.from({ length: issues }, (_, i) => `export function f${i}_${issues}(a, b, c, d, e, f) {\n  return a;\n}`),
    `export const version = ${version};`,
    '',
  ].join('\n');

/** A module of `lines` lines: Node counts each of them as relevant. */
export const filled = (name, lines) => `export const ${name} = 1;\n${'//\n'.repeat(lines - 1)}`;
