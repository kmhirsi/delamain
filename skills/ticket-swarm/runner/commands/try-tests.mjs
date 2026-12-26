import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { processAlive, readJson, TEST_FILE, writeAtomic } from '../files.mjs';
import { failedTestNames } from '../merge/gates.mjs';
import { withLock } from './lock.mjs';
import { git, gitOk, sh } from '../run-files/proc.mjs';
import { removeWorktree } from '../worktrees/deps.mjs';

const INSTALL_MS = 20 * 60e3;
const RUN_MS = 60 * 60e3;
const RUNS_TESTS = /\b(?:tests?|specs?|pytest|vitest|jest|mocha|ctest|nextest)\b/iu;
const FIXTURE = /(?:^|\/)(?:fixtures|__fixtures__|testdata)\//u;

const strings = (list) => [list ?? []].flat().filter((c) => typeof c === 'string' && c.trim());

export const triesFile = (root) => path.join(root, '.claude', 'swarm', 'test-tries.json');

export const testCommands = (sw, commands) =>
  strings(commands).filter((c) => RUNS_TESTS.test(c) || strings(sw?.rerun).includes(c));

export const plainCommand = (cmd) =>
  cmd
    .replaceAll(/\{\w+\}/gu, '')
    .trim()
    .replace(/\s+--$/u, '');

function ticketTests(sw) {
  const [cmd] = testCommands(sw, sw?.ticketChecks ?? sw?.checks);
  return cmd ? plainCommand(cmd) : null;
}

export function readTries(root, pidAlive = processAlive) {
  const tries = readJson(triesFile(root)) ?? {};
  return Object.fromEntries(Object.entries(tries).filter(([, one]) => !one.pid || pidAlive(one.pid)));
}

function saveTry(root, what, outcome) {
  const file = triesFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  const { [what]: _old, ...rest } = readJson(file) ?? {};
  writeAtomic(file, JSON.stringify({ ...rest, ...(outcome && { [what]: outcome }) }, null, 2));
}

export const linesOf = (text) => text.split(/\r?\n/u).filter((line) => line.trim()).length;

function middleFile(root, sw) {
  const isTest = new RegExp(sw.testFile ?? TEST_FILE, 'u');
  const slow = sw.e2e ? new RegExp(sw.e2e, 'u') : null;
  const files = git(root, 'ls-files', '-z')
    .split('\0')
    .filter((f) => isTest.test(f) && !FIXTURE.test(f) && !slow?.test(f))
    .map((file) => ({ file, size: statSync(path.join(root, file), { throwIfNoEntry: false })?.size ?? 0 }))
    .filter(({ size }) => size > 0)
    .toSorted((a, b) => a.size - b.size);
  return files[Math.floor((files.length - 1) / 2)]?.file ?? null;
}

const timed = async (cmd, cwd) => {
  const from = Date.now();
  const { code, out, err } = await sh(cmd, [], { cwd, shell: true, timeoutMs: RUN_MS });
  const text = `${out}\n${err}`;
  return {
    ok: code === 0,
    ms: Date.now() - from,
    lines: linesOf(text),
    failed: code === 0 ? [] : failedTestNames(text),
  };
};

async function tryOne({ root, swarm: sw = {} }) {
  if (!sw.retest) {
    throw new Error('There is no command for one test file: set swarm.retest in docs/agents/board.json.');
  }
  const file = middleFile(root, sw);
  if (!file) {
    throw new Error('There is no test file to run.');
  }
  return { cmd: sw.retest, file, ...(await timed(`${sw.retest} "${file}"`, root)) };
}

async function freshCopy({ root, swarm: sw }, at) {
  const dir = path.join(root, '.claude', 'worktrees', `try-${at}`);
  removeWorktree(root, sw.shareDeps, dir);
  gitOk(root, 'worktree', 'prune');
  git(root, 'worktree', 'add', '--detach', dir, 'HEAD');
  if (sw.install) {
    const { code, out, err } = await sh(sw.install, [], { cwd: dir, shell: true, timeoutMs: INSTALL_MS });
    if (code !== 0) {
      throw new Error(`The install failed: ${`${out}${err}`.trim().slice(-300)}`);
    }
  }
  return dir;
}

async function tryTwo(cfg) {
  const { root, swarm: sw = {} } = cfg;
  const cmd = ticketTests(sw);
  if (!cmd) {
    throw new Error('There is no test command: add one to swarm.checks in docs/agents/board.json.');
  }
  const copies = [1, 2];
  try {
    const first = await freshCopy(cfg, 1);
    const second = await freshCopy(cfg, 2);
    return await withLock(
      'gates',
      async () => {
        const both = await Promise.all([timed(cmd, first), timed(cmd, second)]);
        const ok = both.every((r) => r.ok);
        const again = ok ? null : await timed(cmd, first);
        const failed = [...new Set((again?.ok ? both : [again ?? {}]).flatMap((r) => r.failed ?? []))];
        return { cmd, ok, alone: again?.ok ?? null, failed, ms: Math.max(...both.map((r) => r.ms)) };
      },
      { cwd: root },
    );
  } finally {
    for (const at of copies) {
      removeWorktree(root, sw.shareDeps, path.join(root, '.claude', 'worktrees', `try-${at}`));
    }
    gitOk(root, 'worktree', 'prune');
  }
}

const TRIES = { one: tryOne, two: tryTwo };

function words(what, r) {
  if (what === 'one') {
    return `${r.file}: ${r.ok ? 'passed' : 'failed'}, ${r.lines} lines of output`;
  }
  if (r.ok) {
    return 'Two runs at once passed.';
  }
  const said = r.alone ? 'Two runs at once failed, and one run alone passed.' : 'The tests fail on their own too.';
  return [said, ...r.failed.map((name) => `- ${name}`)].join('\n');
}

export async function tryTests(cfg, [what]) {
  if (!Object.hasOwn(TRIES, what ?? '')) {
    throw new Error('try-tests needs one (how much one passing test file prints) or two (two runs at once)');
  }
  if (readTries(cfg.root)[what]?.pid) {
    throw new Error('This try is already running.');
  }
  saveTry(cfg.root, what, { pid: process.pid, t: new Date().toISOString() });
  let outcome = null;
  try {
    outcome = { ...(await TRIES[what](cfg)), t: new Date().toISOString() };
  } finally {
    saveTry(cfg.root, what, outcome);
  }
  console.log(words(what, outcome));
}
