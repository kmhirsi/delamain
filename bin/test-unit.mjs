// `npm run test:unit -- [files...]`: every test file that is not end-to-end (`*.e2e.test.mjs`), plus the files given.
// `--only <files...>` runs just the files given, and records no time. Each file runs in a `node --test` process of its own, with its own
// time limit: the time its recent passing runs took, plus `MARGIN_MS`. A file over its limit is stopped with its
// whole process tree and fails with its name, so a hung test never holds the gates lock for longer than that.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeAtomic } from '../skills/ticket-swarm/runner/files.mjs';
import { commonDir } from '../skills/ticket-swarm/runner/lockrecord.mjs';
import { killTree } from '../skills/ticket-swarm/runner/proc.mjs';

// The test files of `npm test`.
const TEST = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;
export const SLOW_MS = 60e3;
/** The time a file may take over what it is expected to take. */
export const MARGIN_MS = 30e3;
// What a file with no recorded run may take before its first stop. A file takes 3 to 5 times longer in the full suite,
// where every core runs a file, than alone: a unit file of 25 s alone took over 90 s there.
export const UNIT_EXPECTED_MS = 5 * SLOW_MS;
export const E2E_EXPECTED_MS = 15 * SLOW_MS;
/** The passing runs of each file that its expected time comes from. */
export const KEEP_RUNS = 5;

const slashed = (f) => f.replaceAll('\\', '/').replace(/^\.\//u, '');

/** The files to run: the unit test files of `tracked` (paths from the repo root), then those of `extra`. */
export function unitFiles(tracked, extra = []) {
  const unit = tracked.map(slashed).filter((f) => TEST.test(f) && !E2E.test(f));
  return [...new Set([...unit, ...extra.filter(Boolean).map(slashed)])];
}

/** The note that a run with test files prints: it also runs every unit test. '' when no files are given. */
export function filesNote(extra) {
  return extra.some(Boolean)
    ? 'note: this also runs every unit test; to run only these files, use: npm run test:unit -- --only <file>'
    : '';
}

/** The time `file` (a path from the repo root) is expected to take: the longest of its recorded passing runs. */
export function expectedMs(file, times) {
  const runs = (times?.[slashed(file)] ?? []).filter((ms) => Number.isFinite(ms) && ms > 0);
  if (runs.length > 0) {
    return Math.max(...runs);
  }
  return E2E.test(slashed(file)) ? E2E_EXPECTED_MS : UNIT_EXPECTED_MS;
}

/** The time limit of `file`: its expected time plus `MARGIN_MS`. */
export const fileLimitMs = (file, times) => expectedMs(file, times) + MARGIN_MS;

/** `times` with the duration of each passing file of `results` added, the last `KEEP_RUNS` of each file kept. */
export function recordTimes(times, results) {
  const next = { ...times };
  for (const { file, ms, passed } of results) {
    if (passed) {
      next[slashed(file)] = [...(next[slashed(file)] ?? []), Math.round(ms)].slice(-KEEP_RUNS);
    }
  }
  return next;
}

/** The file of the recorded durations: in the `.claude/swarm` folder of the main checkout, shared by its worktrees. */
const timesFile = (root) => path.join(path.dirname(commonDir(root)), '.claude', 'swarm', 'test-times.json');

/**
 * Runs each of `files` (paths from `root`) in a `node --test` process of its own, `concurrency` at once, each stopped
 * when it runs `margin` ms over `expectedOf(file)`. Its report goes to `out` when it ends, whole. Resolves to whether a file failed (one over its
 * limit fails), the files that took over `SLOW_MS`, and each file's result `{ file, ms, passed }`.
 * @param {string[]} files
 * @param {{ root: string, out: { write: (text: string) => unknown, isTTY?: boolean }, expectedOf: (file: string) => number,
 *   margin?: number, concurrency?: number }} opts
 */
export async function runFiles(
  files,
  { root, out, expectedOf, margin = MARGIN_MS, concurrency = Math.max(1, availableParallelism() - 1) },
) {
  // In a test process `node --test` reports to its parent (`NODE_TEST_CONTEXT`): each file reports on its own.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
  if (out.isTTY) {
    env.FORCE_COLOR = '1';
  }
  const results = [];
  const queue = [...files];
  const one = (file) =>
    new Promise((resolve) => {
      const expected = expectedOf(file);
      const limit = expected + margin;
      const start = Date.now();
      const child = spawn(process.execPath, ['--test', '--test-reporter=spec', file], {
        cwd: root,
        env,
        windowsHide: true,
      });
      const chunks = [];
      child.stdout.on('data', (c) => chunks.push(c));
      child.stderr.on('data', (c) => chunks.push(c));
      let over = false;
      const timer = setTimeout(() => {
        over = true;
        killTree(child);
      }, limit);
      // A process the file left behind can keep the pipes open after the file's own process ended.
      child.on('exit', () => {
        setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, 5e3).unref();
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const ms = Date.now() - start;
        const passed = !over && code === 0;
        let report = `▶ ${slashed(file)}\n${Buffer.concat(chunks).toString('utf8')}`;
        if (over) {
          report +=
            `test at ${slashed(file)}:1:1\n` +
            `✖ ${slashed(file)} timed out after ${Math.round(limit / 1000)}s ` +
            `(expected ${Math.round(expected / 1000)}s + ${Math.round(margin / 1000)}s); it was stopped\n`;
        }
        out.write(report.endsWith('\n') ? report : `${report}\n`);
        results.push({ file, ms, passed });
        resolve();
      });
    });
  // Each worker takes the next file when its file ends; the workers run in parallel.
  const worker = () => {
    const file = queue.shift();
    return file === undefined ? Promise.resolve() : one(file).then(worker);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  const slow = results
    .filter((r) => r.passed && r.ms > SLOW_MS && !E2E.test(slashed(r.file)))
    .map((r) => `${slashed(r.file)} (${Math.round(r.ms / 1000)}s)`);
  return { failed: results.some((r) => !r.passed), slow, results };
}

async function main(args) {
  const root = path.resolve(import.meta.dirname, '..');
  process.chdir(root);
  const only = args[0] === '--only';
  const extra = only ? args.slice(1) : args;
  const note = only ? '' : filesNote(extra);
  if (note) {
    console.log(note);
  }
  const tracked = only
    ? []
    : execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        .split('\0')
        // A tracked file deleted in the worktree does not run.
        .filter((f) => f && existsSync(f));
  const files = unitFiles(tracked, extra).map((f) => slashed(path.relative(root, path.resolve(root, f))));
  const store = timesFile(root);
  const times = readJson(store) ?? {};
  const { failed, slow, results } = await runFiles(files, {
    root,
    out: process.stdout,
    expectedOf: (file) => expectedMs(file, times),
  });
  // Only a full run records: a file alone runs faster than in the full suite, which its limit must allow for.
  if (!only) {
    // Read again: another run may have recorded its own files meanwhile.
    mkdirSync(path.dirname(store), { recursive: true });
    writeAtomic(store, `${JSON.stringify(recordTimes(readJson(store) ?? {}, results), null, 2)}\n`);
  }
  const passed = results.filter((r) => r.passed).length;
  console.log(`# files ${results.length}, passed ${passed}, failed ${results.length - passed}`);
  for (const file of slow) {
    console.log(`warning: over ${SLOW_MS / 1000}s, make it an end-to-end test: ${file}`);
  }
  if (failed) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  void main(process.argv.slice(2));
}
