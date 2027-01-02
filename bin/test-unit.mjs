import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, constants, cpus as cpuList, getPriority, setPriority, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeAtomic, commonDir, processAlive } from '../skills/ticket-swarm/runner/interface-files.mjs';
import { killTree } from '../skills/ticket-swarm/runner/interface-processes.mjs';

const TEST = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;
export const SLOW_MS = 60e3;
export const MARGIN_MS = 60e3;
export const MARGIN_SHARE = 2;

export const marginMs = (expected, floor = MARGIN_MS) => Math.max(floor, Math.round(expected * MARGIN_SHARE));
export const UNIT_EXPECTED_MS = 5 * SLOW_MS;
export const E2E_EXPECTED_MS = 15 * SLOW_MS;
export const LOCAL_FILE_CAP_MS = 10 * SLOW_MS;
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
  return onCi(env) ? Math.max(1, cpus) : usableCpus(cpus);
}

export const CPU_SHARE = 0.8;
export const usableCpus = (cpus) => Math.max(1, Math.floor(cpus * CPU_SHARE));

export const BUSY_TARGET = CPU_SHARE;
export const CI_BUSY_TARGET = 0.95;
export const busyTargetOf = (env) => (onCi(env) ? CI_BUSY_TARGET : BUSY_TARGET);

export const e2eJobsOf = (env, cpus) => {
  const raw = String(env?.SWARM_TEST_E2E ?? '').trim();
  if (/^[1-9]\d*$/u.test(raw) && Number.isSafeInteger(Number(raw))) {
    return Number(raw);
  }
  return onCi(env) ? Infinity : Math.max(1, Math.floor(cpus / 6));
};

export function affinityCommand(platform, pid, count) {
  const mask = (1n << BigInt(count)) - 1n;
  if (platform === 'win32') {
    const set = `(Get-Process -Id ${pid}).ProcessorAffinity = [IntPtr]${mask}`;
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', set]];
  }
  return platform === 'linux' ? ['taskset', ['-a', '-p', mask.toString(16), String(pid)]] : null;
}

export function holdCpus(
  env,
  {
    platform = process.platform,
    pid = process.pid,
    cpus = cpuList().length,
    free = availableParallelism(),
    exec = execFileSync,
  } = {},
) {
  const count = usableCpus(cpus);
  if (onCi(env) || free <= count || cpus > 62) {
    return null;
  }
  const command = affinityCommand(platform, pid, count);
  if (!command) {
    return null;
  }
  try {
    exec(...command, { stdio: 'ignore', windowsHide: true });
    return count;
  } catch {
    return null;
  }
}
export const BROWSER_JOBS = 4;
const BROWSER = /fixtures\/browser\.mjs|launchBrowser|playwright|phone-walk\.mjs/u;

export function browserJobsFrom(env) {
  const raw = String(env?.SWARM_TEST_BROWSERS ?? '').trim();
  return /^[1-9]\d*$/u.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : BROWSER_JOBS;
}

export const launchesBrowser = (text) => BROWSER.test(text);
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

export const admits = ({ running, cap, busy, target = BUSY_TARGET }) =>
  running === 0 || (running < cap && busy < target);

export const firstCap = (max, full = false) => Math.max(1, full ? max : Math.ceil(max / 2));

export const nextCap = ({ cap, max, over }) => (over ? Math.max(1, Math.floor(cap / 2)) : Math.min(max, cap + 1));

export const shareAmong = (max, runs) => Math.max(1, Math.floor(max / Math.max(1, runs)));

export function yieldToOthers(os = { getPriority, setPriority }) {
  const low = constants.priority.PRIORITY_BELOW_NORMAL;
  if (os.getPriority() < low) {
    os.setPriority(low);
  }
}

export const RUNS_DIR = path.join(tmpdir(), 'delamain-test-runs');

export function joinRuns(dir = RUNS_DIR, pid = process.pid, alive = processAlive) {
  mkdirSync(dir, { recursive: true });
  const mine = path.join(dir, String(pid));
  writeFileSync(mine, '');
  const leave = () => rmSync(mine, { force: true });
  const count = () => {
    const names = readdirSync(dir);
    const live = names.filter((name) => alive(Number(name)));
    for (const name of names.filter((one) => !live.includes(one))) {
      rmSync(path.join(dir, name), { force: true });
    }
    return Math.max(1, live.length);
  };
  return { count, leave };
}

export const slowestFirst = (files, expectedOf) => files.toSorted((a, b) => expectedOf(b) - expectedOf(a));

export const fastestFirst = (files, expectedOf, priority = []) => {
  const rank = new Set(priority);
  const key = (file) => (rank.has(file) ? 0 : 1);
  return files.toSorted((a, b) => key(a) - key(b) || expectedOf(a) - expectedOf(b));
};

export function shareOf(files, share, kindOf = () => 0) {
  const [, part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(share) ?? [];
  if (!part || Number(part) > Number(parts)) {
    throw new Error(`--share takes a part and a count, as in 1/4, not ${share}`);
  }
  return files
    .toSorted((a, b) => kindOf(a) - kindOf(b) || (a < b ? -1 : 1))
    .filter((_, i) => i % Number(parts) === Number(part) - 1);
}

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
    browser = { is: () => false, cap: Infinity },
    e2e = { is: () => false, cap: Infinity },
    target = BUSY_TARGET,
    budgetMs = Infinity,
    priority = [],
    runs = () => 1,
    failFast = false,
    capMs = Infinity,
  },
) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
  if (out.isTTY) {
    env.FORCE_COLOR = '1';
  }
  const results = [];
  const live = new Set();
  let halted = false;
  let unfinished = 0;
  const queue = Number.isFinite(budgetMs) ? fastestFirst(files, expectedOf, priority) : slowestFirst(files, expectedOf);
  const again = [];
  let doneMs = 0;
  out.write(`${progressLine({ total: files.length, totalMs: files.reduce((sum, f) => sum + expectedOf(f), 0) })}\n`);
  const halt = () => {
    halted = true;
    unfinished += queue.length;
    queue.length = 0;
    again.length = 0;
    for (const child of live) {
      killTree(child);
    }
  };
  const one = (file, alone = false) =>
    new Promise((resolve) => {
      const expected = expectedOf(file);
      const allowance = marginMs(expected, margin);
      const limit = Math.min((expected + allowance) * (alone ? 2 : 1), capMs);
      const start = Date.now();
      const child = spawn(process.execPath, ['--test', '--test-reporter=spec', file], {
        cwd: root,
        env,
        windowsHide: true,
      });
      const chunks = [];
      live.add(child);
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
        live.delete(child);
        clearTimeout(timer);
        if (halted) {
          unfinished += 1;
          resolve({ ms: 0, expected, over: false });
          return;
        }
        const ms = Date.now() - start;
        const passed = !over && code === 0;
        if (over && !alone && !failFast) {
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
            (alone
              ? `✖ ${slashed(file)} timed out again after ${Math.round(limit / 1000)}s, alone; it was stopped\n`
              : `✖ ${slashed(file)} timed out after ${Math.round(limit / 1000)}s; it was stopped\n`);
        }
        out.write(report.endsWith('\n') ? report : `${report}\n`);
        results.push(alone ? { file, ms, passed, alone } : { file, ms, passed });
        doneMs += expected;
        out.write(`${progressLine({ done: results.length, doneMs, file: slashed(file), ok: passed })}\n`);
        resolve({ ms, expected, over });
        if (failFast && !passed) {
          halt();
        }
      });
    });
  const budget = setTimeout(halt, Number.isFinite(budgetMs) ? budgetMs : 2 ** 31 - 1);
  budget.unref();
  let cap = Math.min(concurrency, first);
  let lowest = cap;
  let running = 0;
  let browsers = 0;
  let ends = 0;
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
      const peers = runs();
      const browserCap = shareAmong(browser.cap, peers);
      const e2eCap = shareAmong(e2e.cap, peers);
      const free = (f) => (browsers < browserCap || !browser.is(f)) && (ends < e2eCap || !e2e.is(f));
      const room = () => ({ running, cap: Math.min(cap, shareAmong(concurrency, peers)), busy, target });
      while (queue.length > 0 && admits(room())) {
        const at = queue.findIndex(free);
        if (at < 0) {
          break;
        }
        const [file] = queue.splice(at, 1);
        const heavy = browser.is(file);
        running += 1;
        browsers += heavy ? 1 : 0;
        const whole = e2e.is(file);
        ends += whole ? 1 : 0;
        peak = Math.max(peak, running);
        busy += 1 / load.cpus;
        void one(file).then((ran) => {
          cap = nextCap({ cap, max: concurrency, ...ran });
          lowest = Math.min(lowest, cap);
          running -= 1;
          browsers -= heavy ? 1 : 0;
          ends -= whole ? 1 : 0;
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
  await again.reduce((prev, file) => prev.then(() => (halted ? undefined : one(file, true))), Promise.resolve());
  clearTimeout(budget);
  const slow = results
    .filter((r) => r.passed && r.ms > SLOW_MS && !E2E.test(slashed(r.file)))
    .map((r) => `${slashed(r.file)} (${Math.round(r.ms / 1000)}s)`);
  return { failed: results.some((r) => !r.passed), slow, results, peak, lowest, again: again.length, unfinished };
}

export const OUT_OF_TIME = 3;

export function budgetOf(given) {
  const passes = given.includes('--budget-passes');
  const args = given.filter((arg) => arg !== '--budget-passes');
  const at = args.indexOf('--budget');
  const seconds = at < 0 ? Number.NaN : Number(args[at + 1]);
  const withoutBudget = at < 0 ? args : args.filter((_, i) => i !== at && i !== at + 1);
  const from = withoutBudget.indexOf('--first');
  const stop = from < 0 ? -1 : withoutBudget.findIndex((arg, i) => i > from && arg.startsWith('--'));
  const end = from < 0 ? -1 : stop < 0 ? withoutBudget.length : stop;
  const rest = from < 0 ? withoutBudget : [...withoutBudget.slice(0, from), ...withoutBudget.slice(end)];
  const first = from < 0 ? [] : withoutBudget.slice(from + 1, end);
  return { rest, first, budgetMs: seconds > 0 ? seconds * 1000 : Infinity, passes };
}

const withBrowser = (f) => existsSync(f) && launchesBrowser(readFileSync(f, 'utf8'));

async function main(given) {
  const at = given.indexOf('--share');
  const share = at < 0 ? null : given[at + 1];
  const {
    rest: args,
    budgetMs,
    first: priority,
    passes,
  } = budgetOf(at < 0 ? given : given.filter((_, i) => i !== at && i !== at + 1));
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
  const every = (all ? allFiles(tracked) : unitFiles(tracked, extra)).map((f) =>
    slashed(path.relative(root, path.resolve(root, f))),
  );
  const files = share ? shareOf(every, share, (f) => (withBrowser(f) ? 0 : E2E.test(f) ? 1 : 2)) : every;
  const store = timesFile(root);
  const times = readJson(store) ?? {};
  const hashes = new Map(files.map((f) => [f, existsSync(f) ? contentHash(readFileSync(f, 'utf8')) : undefined]));
  const cpus = cpuList().length;
  const concurrency = jobsFrom(process.env, cpus);
  const e2eCap = e2eJobsOf(process.env, cpus);
  const target = busyTargetOf(process.env);
  const heavy = new Set(files.filter(withBrowser));
  const first = firstCap(concurrency, true);
  const peers = joinRuns();
  process.on('exit', peers.leave);
  yieldToOthers();
  const held = holdCpus(process.env);
  const { failed, slow, results, peak, lowest, again, unfinished } = await runFiles(files, {
    runs: peers.count,
    root,
    out: process.stdout,
    concurrency,
    first,
    budgetMs,
    priority,
    failFast: !onCi(process.env),
    capMs: onCi(process.env) ? Infinity : LOCAL_FILE_CAP_MS,
    browser: { is: (file) => heavy.has(file), cap: browserJobsFrom(process.env) },
    e2e: { is: (file) => E2E.test(slashed(file)), cap: e2eCap },
    target,
    expectedOf: (file) => expectedMs(file, times, hashes.get(file)),
  });
  peers.leave();
  if (!only) {
    mkdirSync(path.dirname(store), { recursive: true });
    const next = recordTimes(readJson(store) ?? {}, results, (file) => hashes.get(file));
    writeAtomic(store, `${JSON.stringify(next, null, 2)}\n`);
  }
  const passed = results.filter((r) => r.passed).length;
  console.log(`# files ${results.length}, passed ${passed}, failed ${results.length - passed}`);
  console.log(
    `# at most ${peak} of ${concurrency} files at once (the cap starts at ${first}, fell to ${lowest}); ` +
      `${again} timed out and ran again alone; no more than ${browserJobsFrom(process.env)} files with a browser run together; no file starts while the CPUs are over ${target * 100}% busy`,
  );
  if (Number.isFinite(e2eCap)) {
    console.log(`# no more than ${e2eCap} end-to-end files run together`);
  }
  if (held) {
    console.log(`# the run and what it starts are held to ${held} of ${cpus} CPUs`);
  }
  for (const file of slow) {
    console.log(`warning: over ${SLOW_MS / 1000}s, make it an end-to-end test: ${file}`);
  }
  if (failed && unfinished > 0) {
    console.log(
      `\n!!! STOPPED AT THE FIRST FAILURE: ${unfinished} of ${files.length} test files not run to the end. !!!`,
    );
  } else if (unfinished > 0) {
    console.log(
      `\n!!! OUT OF TIME: the budget of ${budgetMs / 1000} s ended with ${unfinished} of ${files.length} test files not run to the end. CI runs them. !!!`,
    );
  }
  if (failed) {
    process.exitCode = 1;
  } else if (unfinished > 0 && passes) {
    console.error(
      `[tests] !!! OUT OF TIME: passed with ${unfinished} of ${files.length} test files not run to the end. CI runs them. !!!`,
    );
  } else if (unfinished > 0) {
    process.exitCode = OUT_OF_TIME;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  void main(process.argv.slice(2));
}
