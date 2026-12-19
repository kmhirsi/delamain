import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { availableParallelism, cpus as cpuList } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeAtomic, commonDir } from '../skills/ticket-swarm/runner/interface-files.mjs';
import { killTree } from '../skills/ticket-swarm/runner/interface-processes.mjs';

const TEST = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;
export const SLOW_MS = 60e3;
export const MARGIN_MS = 30e3;
export const MARGIN_SHARE = 0.5;

export const marginMs = (expected, floor = MARGIN_MS) => Math.max(floor, Math.round(expected * MARGIN_SHARE));
export const UNIT_EXPECTED_MS = 5 * SLOW_MS;
export const E2E_EXPECTED_MS = 15 * SLOW_MS;
export const KEEP_RUNS = 5;
export const KEEP_CONTENTS = 3;

const slashed = (f) => f.replaceAll('\\', '/').replace(/^\.\//u, '');

export const contentHash = (text) =>
  createHash('sha1').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12);

const runsOf = (times, file) =>
  (times?.[slashed(file)] ?? []).filter((r) => r && typeof r.hash === 'string' && Number.isFinite(r.ms) && r.ms > 0);

export function unitFiles(tracked, extra = []) {
  const unit = tracked.map(slashed).filter((f) => TEST.test(f) && !E2E.test(f));
  return [...new Set([...unit, ...extra.filter(Boolean).map(slashed)])];
}

export function filesNote(extra) {
  return extra.some(Boolean)
    ? 'note: this also runs every unit test; to run only these files, use: npm run test:unit -- --only <file>'
    : '';
}

export const progressLine = (event) => `# swarm-progress ${JSON.stringify(event)}`;

export const onCi = (env) => /^(?:1|true)$/iu.test(String(env?.CI ?? '').trim());

export function jobsFrom(env, cpus) {
  const raw = String(env?.SWARM_TEST_JOBS ?? '').trim();
  if (/^[1-9]\d*$/u.test(raw) && Number.isSafeInteger(Number(raw))) {
    return Number(raw);
  }
  return Math.max(1, onCi(env) ? cpus : cpus - 1);
}

export const BUSY_TARGET = 0.85;
export const SAMPLE_MS = 1000;

export function busyShare(before, after) {
  let busy = 0;
  let total = 0;
  after.forEach((cpu, i) => {
    const prev = before[i]?.times;
    if (!prev) {
      return;
    }
    const spent = Object.keys(cpu.times).reduce((sum, k) => sum + cpu.times[k] - (prev[k] ?? 0), 0);
    busy += spent - (cpu.times.idle - prev.idle);
    total += spent;
  });
  return total > 0 ? Math.min(1, Math.max(0, busy / total)) : 0;
}

export function cpuLoad(read = cpuList) {
  let last = read();
  let share;
  return {
    cpus: Math.max(1, last.length),
    sample() {
      const now = read();
      const measured = busyShare(last, now);
      last = now;
      share = share === undefined ? measured : (share + measured) / 2;
      return share;
    },
  };
}

export const admits = ({ running, cap, busy, late = 0, target = BUSY_TARGET }) =>
  running === 0 || (running < cap && busy < target && late === 0);

export const firstCap = (max, full = false) => Math.max(1, full ? max : Math.ceil(max / 2));

export const nextCap = ({ cap, max, ms, expected, over }) => {
  if (over) {
    return Math.max(1, Math.floor(cap / 2));
  }
  return ms > expected ? Math.max(1, cap - 1) : Math.min(max, cap + 1);
};

export const slowestFirst = (files, expectedOf) => files.toSorted((a, b) => expectedOf(b) - expectedOf(a));

export const allFiles = (tracked) => [...new Set(tracked.map(slashed).filter((f) => TEST.test(f)))];

export function expectedMs(file, times, hash) {
  const runs = runsOf(times, file).filter((r) => r.hash === hash);
  if (runs.length > 0) {
    return Math.max(...runs.map((r) => r.ms));
  }
  return E2E.test(slashed(file)) ? E2E_EXPECTED_MS : UNIT_EXPECTED_MS;
}

export const fileLimitMs = (file, times, hash) => {
  const expected = expectedMs(file, times, hash);
  return expected + marginMs(expected);
};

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

const timesFile = (root) => path.join(path.dirname(commonDir(root)), '.claude', 'swarm', 'test-times.json');

export async function runFiles(
  files,
  {
    root,
    out,
    expectedOf,
    margin = MARGIN_MS,
    concurrency = Math.max(1, availableParallelism() - 1),
    first = firstCap(concurrency),
    load = cpuLoad(),
    sampleMs = SAMPLE_MS,
  },
) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
  if (out.isTTY) {
    env.FORCE_COLOR = '1';
  }
  const results = [];
  const queue = slowestFirst(files, expectedOf);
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
          out.write(
            `↻ ${slashed(file)} timed out after ${Math.round(limit / 1000)}s ` +
              `(expected ${Math.round(expected / 1000)}s + ${Math.round(allowance / 1000)}s); it runs again alone at the end\n`,
          );
          again.push(file);
          resolve({ ms, expected, over });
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
        resolve({ ms, expected, over });
      });
    });
  const active = new Map();
  const lateNow = () => [...active.values()].filter(({ start, expected }) => Date.now() - start > expected).length;
  let cap = Math.min(concurrency, first);
  let lowest = cap;
  let running = 0;
  let peak = 0;
  await new Promise((r) => setTimeout(r, sampleMs / 4));
  let busy = load.sample();
  await new Promise((resolve) => {
    const finish = () => {
      if (running === 0 && queue.length === 0) {
        clearInterval(timer);
        resolve();
      }
    };
    const fill = () => {
      while (queue.length > 0 && admits({ running, cap, busy, late: lateNow() })) {
        const file = queue.shift();
        running += 1;
        peak = Math.max(peak, running);
        busy += 1 / load.cpus;
        active.set(file, { start: Date.now(), expected: expectedOf(file) });
        void one(file).then((ran) => {
          active.delete(file);
          cap = nextCap({ cap, max: concurrency, ...ran });
          lowest = Math.min(lowest, cap);
          running -= 1;
          fill();
          finish();
        });
      }
    };
    const timer = setInterval(() => {
      busy = load.sample();
      fill();
    }, sampleMs);
    fill();
    finish();
  });
  await again.reduce((prev, file) => prev.then(() => one(file, true)), Promise.resolve());
  const slow = results
    .filter((r) => r.passed && r.ms > SLOW_MS && !E2E.test(slashed(r.file)))
    .map((r) => `${slashed(r.file)} (${Math.round(r.ms / 1000)}s)`);
  return { failed: results.some((r) => !r.passed), slow, results, peak, lowest, again: again.length };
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
        .filter((f) => f && existsSync(f));
  const files = (all ? allFiles(tracked) : unitFiles(tracked, extra)).map((f) =>
    slashed(path.relative(root, path.resolve(root, f))),
  );
  const store = timesFile(root);
  const times = readJson(store) ?? {};
  const hashes = new Map(files.map((f) => [f, existsSync(f) ? contentHash(readFileSync(f, 'utf8')) : undefined]));
  const concurrency = jobsFrom(process.env, availableParallelism());
  const first = firstCap(concurrency, onCi(process.env));
  const { failed, slow, results, peak, lowest, again } = await runFiles(files, {
    root,
    out: process.stdout,
    concurrency,
    first,
    expectedOf: (file) => expectedMs(file, times, hashes.get(file)),
  });
  if (!only) {
    mkdirSync(path.dirname(store), { recursive: true });
    const next = recordTimes(readJson(store) ?? {}, results, (file) => hashes.get(file));
    writeAtomic(store, `${JSON.stringify(next, null, 2)}\n`);
  }
  const passed = results.filter((r) => r.passed).length;
  console.log(`# files ${results.length}, passed ${passed}, failed ${results.length - passed}`);
  console.log(
    `# at most ${peak} of ${concurrency} files at once (the cap starts at ${first}, fell to ${lowest}); ` +
      `${again} timed out and ran again alone; no file starts while one runs late or the CPUs are over ${BUSY_TARGET * 100}% busy`,
  );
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
