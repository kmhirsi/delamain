// The fixture repos and the fake exec of the quality-history end-to-end tests: git and jscpd run for real, CI is
// faked, and each call and lock is kept so a test can tell that no test ran and no lock was taken.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from '../health/registry/schedule.mjs';
import { execFile } from '../health/index.mjs';

export const GATES = ['npm run check', 'npm test'];
export const DAY = 24 * 60 * 60e3;
export const WAIT_MS = 30e3;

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

/** A git repo on `main` with a board config, a CI workflow, a `.gitignore` and a `node --test` script. */
export function repo(t) {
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
      '.github/workflows/ci.yml': 'name: ci\non: [push]\njobs: {}\n',
      'docs/agents/board.json': JSON.stringify(config),
      'package.json': JSON.stringify({ name: 'widget', type: 'module', scripts: { test: 'node --test' } }),
    },
    300,
  );
  return root;
}

/** The fake `exec` and lock: git and Node run for real, any other program answers nothing. */
export function fakeWorld() {
  const world = { calls: [], locks: [] };
  world.exec = (command, args, options = {}) => {
    const list = Array.isArray(args) ? args : [];
    world.calls.push([command, ...list].join(' '));
    if (/^git(?:\.exe)?$/u.test(command) || command === process.execPath) {
      const { async: beside, ...rest } = options;
      const out = execFile(command, list, rest);
      return beside ? Promise.resolve(out) : out;
    }
    return options.async ? Promise.resolve('') : '';
  };
  world.lock = async (name, run) => {
    world.locks.push(name);
    return await run();
  };
  return world;
}

/** The CI outcome of each HEAD: green, with no call to `gh`. */
const green = (_root, sha) => ({ status: 'pass', detail: `CI green at ${sha.slice(0, 8)}` });

export const schedule = (root, world) =>
  scheduleChecks({ root, exec: world.exec, lock: world.lock, ciState: green });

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

/** Tick, then wait until the history has `count` records. */
export async function runUntil(checks, root, count = 1) {
  const end = Date.now() + WAIT_MS;
  checks.tick();
  const poll = async () => {
    if (records(root).length >= count) {
      return records(root);
    }
    assert.ok(Date.now() < end, `no record ${count} in ${historyOf(root)}`);
    await sleep(50);
    return poll();
  };
  return poll();
}

/** The record of one run on a repo with `files`. */
export async function recordOf(t, files) {
  const root = repo(t);
  commit(root, files, 1);
  const world = fakeWorld();
  const [record] = await runUntil(schedule(root, world), root);
  return { root, world, record };
}

export function fileOf(record, name) {
  const row = record.files.find((f) => f.file.replaceAll('\\', '/') === name);
  assert.ok(row, `no file ${name}: ${record.files.map((f) => f.file).join(', ')}`);
  return row;
}

/** A module with `issues` functions of 6 parameters, each one issue. */
export const source = (issues, version = 0) =>
  [
    ...Array.from({ length: issues }, (_, i) => `export function f${i}_${issues}(a, b, c, d, e, f) {\n  return a;\n}`),
    `export const version = ${version};`,
    '',
  ].join('\n');
