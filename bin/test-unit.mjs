// `npm run test:unit -- [files...]`: every test file that is not end-to-end (`*.e2e.test.mjs`), plus the files given.
// `--only <files...>` runs just the files given, and records no time. Each file runs in a `node --test` process of its own, with its own
// time limit: the time its recent passing runs took, plus `marginMs` of it. A file over its limit is stopped with its
// whole process tree and fails with its name, so a hung test never holds the gates lock for longer than that.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeAtomic } from '../skills/ticket-swarm/runner/files.mjs';
import { commonDir } from '../skills/ticket-swarm/runner/commands/lockrecord.mjs';
import { killTree } from '../skills/ticket-swarm/runner/run-files/proc.mjs';

// The test files of `npm test`.
const TEST = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;
export const SLOW_MS = 60e3;
/** The least time a file may take over what it is expected to take. */
export const MARGIN_MS = 30e3;
/** The share of its expected time a long file may take over it: its time grows with the load of the full suite. */
export const MARGIN_SHARE = 0.5;

/** The time a file expected to take `expected` ms may take over it: `MARGIN_SHARE` of it, at least `floor`. */
export const marginMs = (expected, floor = MARGIN_MS) => Math.max(floor, Math.round(expected * MARGIN_SHARE));
// What a file with no recorded run may take before its first stop. A file takes 3 to 5 times longer in the full suite,
// where every core runs a file, than alone: a unit file of 25 s alone took over 90 s there.
export const UNIT_EXPECTED_MS = 5 * SLOW_MS;
export const E2E_EXPECTED_MS = 15 * SLOW_MS;
/** The passing runs of each content of a file that its expected time comes from. */
export const KEEP_RUNS = 5;
/** The contents of each file whose runs are kept: the worktrees of every branch share the record. */
export const KEEP_CONTENTS = 3;

const slashed = (f) => f.replaceAll('\\', '/').replace(/^\.\//u, '');

/** The hash of a test file's text, whatever its line ends. */
export const contentHash = (text) =>
  createHash('sha1').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12);

/** The recorded runs of `file`, each `{ hash, ms }`: a run recorded with no content hash is dropped. */
const runsOf = (times, file) =>
  (times?.[slashed(file)] ?? []).filter((r) => r && typeof r.hash === 'string' && Number.isFinite(r.ms) && r.ms > 0);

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

/** The `# swarm-progress` line for `{ total, totalMs }` or `{ done, doneMs, file, ok }`, with no line end. */
export const progressLine = (event) => `# swarm-progress ${JSON.stringify(event)}`;

/** The file concurrency: `SWARM_TEST_JOBS` when a whole number from 1 up, else CPUs - 1 (at least 1). */
export function jobsFrom(env, cpus) {
  const raw = String(env?.SWARM_TEST_JOBS ?? '').trim();
  return /^[1-9]\d*$/u.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : Math.max(1, cpus - 1);
}

/** The files of `--all`: every test file of `tracked`, unit and end-to-end. */
export const allFiles = (tracked) => [...new Set(tracked.map(slashed).filter((f) => TEST.test(f)))];

/**
 * The time `file` (a path from the repo root) is expected to take: the longest of the recorded passing runs of its
 * content `hash`. Runs of another content of the file (another branch, an older commit) set no expectation.
 */
export function expectedMs(file, times, hash) {
  const runs = runsOf(times, file).filter((r) => r.hash === hash);
  if (runs.length > 0) {
    return Math.max(...runs.map((r) => r.ms));
  }
  return E2E.test(slashed(file)) ? E2E_EXPECTED_MS : UNIT_EXPECTED_MS;
}

/** The time limit of `file` with content `hash`: its expected time plus `marginMs` of it. */
export const fileLimitMs = (file, times, hash) => {
  const expected = expectedMs(file, times, hash);
  return expected + marginMs(expected);
};

/**
 * `times` with each passing run of `results` in the pool (not `alone`) added with its file's content hash (`hashOf(file)`, a path with `/`). Of each file it keeps
 * the last `KEEP_RUNS` runs of each of its last `KEEP_CONTENTS` contents.
 */
export function recordTimes(times, results, hashOf) {
  const next = { ...times };
  for (const { file, ms, passed, alone } of results) {
    const hash = hashOf(slashed(file));
    if (!passed || alone || typeof hash !== 'string') {
      continue;
    }
    const runs = [...runsOf(next, file), { hash, ms: Math.round(ms) }];
    const contents = new Set([...new Set(runs.toReversed().map((r) => r.hash))].slice(0, KEEP_CONTENTS));
    next[slashed(file)] = runs.filter(
      (r, i) => contents.has(r.hash) && runs.slice(i + 1).filter((s) => s.hash === r.hash).length < KEEP_RUNS,
    );
  }
  return next;
}

/** The file of the recorded durations: in the `.claude/swarm` folder of the main checkout, shared by its worktrees. */
const timesFile = (root) => path.join(path.dirname(commonDir(root)), '.claude', 'swarm', 'test-times.json');

/**
 * Runs each of `files` (paths from `root`) in a `node --test` process of its own, `concurrency` at once, each stopped
 * when it runs `marginMs(expectedOf(file), margin)` ms over `expectedOf(file)`. Its report goes to `out` when it ends,
 * whole. A file stopped so runs again alone at the end, with twice its limit: the load of the full suite, and of other
 * runs on the machine, can slow a whole file 2 to 3 times. Resolves to whether a file failed (one over its limit alone
 * fails), the files that took over `SLOW_MS`, and each file's result `{ file, ms, passed, alone? }`.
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
  const again = [];
  let doneMs = 0;
  out.write(`${progressLine({ total: files.length, totalMs: files.reduce((sum, f) => sum + expectedOf(f), 0) })}\n`);
  const one = (file, alone = false) =>
    new Promise((resolve) => {
      const expected = expectedOf(file);
      const allowance = marginMs(expected, margin);
      const limit = (expected + allowance) * (alone ? 2 : 1);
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
        if (over && !alone) {
          // No `✖` and no `test at` line: a gate reads those as failed tests, and the file may pass alone.
          out.write(
            `↻ ${slashed(file)} timed out after ${Math.round(limit / 1000)}s ` +
              `(expected ${Math.round(expected / 1000)}s + ${Math.round(allowance / 1000)}s); it runs again alone at the end\n`,
          );
          again.push(file);
          resolve();
          return;
        }
        let report = `▶ ${slashed(file)}\n${Buffer.concat(chunks).toString('utf8')}`;
        if (over) {
          report +=
            `test at ${slashed(file)}:1:1\n` +
            `✖ ${slashed(file)} timed out again after ${Math.round(limit / 1000)}s, alone; it was stopped\n`;
        }
        out.write(report.endsWith('\n') ? report : `${report}\n`);
        results.push(alone ? { file, ms, passed, alone } : { file, ms, passed });
        doneMs += expected;
        out.write(`${progressLine({ done: results.length, doneMs, file: slashed(file), ok: passed })}\n`);
        resolve();
      });
    });
  // Each worker takes the next file when its file ends; the workers run in parallel.
  const worker = () => {
    const file = queue.shift();
    return file === undefined ? Promise.resolve() : one(file).then(worker);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  // One at a time: alone is the point.
  await again.reduce((prev, file) => prev.then(() => one(file, true)), Promise.resolve());
  const slow = results
    .filter((r) => r.passed && r.ms > SLOW_MS && !E2E.test(slashed(r.file)))
    .map((r) => `${slashed(r.file)} (${Math.round(r.ms / 1000)}s)`);
  return { failed: results.some((r) => !r.passed), slow, results };
}

async function main(args) {
  const root = path.resolve(import.meta.dirname, '..');
  process.chdir(root);
  const only = args[0] === '--only';
  const all = args[0] === '--all';
  const extra = only ? args.slice(1) : all ? [] : args;
  const note = only || all ? '' : filesNote(extra);
  if (note) {
    console.log(note);
  }
  const tracked = only
    ? []
    : execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        .split('\0')
        // A tracked file deleted in the worktree does not run.
        .filter((f) => f && existsSync(f));
  const files = (all ? allFiles(tracked) : unitFiles(tracked, extra)).map((f) =>
    slashed(path.relative(root, path.resolve(root, f))),
  );
  const store = timesFile(root);
  const times = readJson(store) ?? {};
  // The content each file has at the start of the run: what its expectation is for, and what its run records.
  const hashes = new Map(files.map((f) => [f, existsSync(f) ? contentHash(readFileSync(f, 'utf8')) : undefined]));
  const { failed, slow, results } = await runFiles(files, {
    root,
    out: process.stdout,
    concurrency: jobsFrom(process.env, availableParallelism()),
    expectedOf: (file) => expectedMs(file, times, hashes.get(file)),
  });
  // Only a full run records: a file alone runs faster than in the full suite, which its limit must allow for.
  if (!only) {
    // Read again: another run may have recorded its own files meanwhile.
    mkdirSync(path.dirname(store), { recursive: true });
    const next = recordTimes(readJson(store) ?? {}, results, (file) => hashes.get(file));
    writeAtomic(store, `${JSON.stringify(next, null, 2)}\n`);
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
