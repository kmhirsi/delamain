import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ownCommandEnv } from '../../../update-gh-board/path-only.mjs';
import { LOCK_TAKEN, ON_MACHINE } from '../merge/gate-progress.mjs';
import {
  agentsAtOnce,
  commonDir,
  lockRecord,
  lockSlots,
  MAX_AGENTS,
  MAX_SLOTS,
  RUN_ENV,
  runName,
  testSlots,
} from './lockrecord.mjs';
import { machinesServe } from '../machines/store.mjs';
import { runOnMachines } from '../machines/pool.mjs';
import { killTree } from '../run-files/proc.mjs';
import { fullRuns, holders, inQueue, leaveSlot, runsIn, takeSlot } from './slot-queue.mjs';

export function shellJoin(args, platform = process.platform) {
  if (args.length === 1) {
    return args[0];
  }
  return args
    .map((a) => {
      if (a !== '' && !/[\s"'`$&|<>^%()!;*?\\]/u.test(a)) {
        return a;
      }
      return platform === 'win32'
        ? `"${a.replaceAll('"', String.raw`\"`)}"`
        : `'${a.replaceAll("'", String.raw`'\''`)}'`;
    })
    .join(' ');
}

export async function acquire(dir, name, options = {}) {
  const { slots = 1, most = MAX_SLOTS, run = null, slotsOf = () => Infinity, owner = {} } = options;
  const { pollMs = 2000, quiet = false, onWait = () => {} } = options;
  const wait = (waited) => {
    onWait();
    if (!quiet && waited % 30 === 0) {
      console.error(`[lock ${name}] waiting...`);
    }
  };
  return await inQueue(`${dir}.q`, { run, pollMs, onWait: wait }, (isNext) => {
    const busy = holders(dir, most);
    if (!isNext(fullRuns(runsIn(dir, busy), slotsOf))) {
      return null;
    }
    const mine = { pid: process.pid, t: Date.now(), ...(run && { run }), ...owner };
    return takeSlot(dir, { busy, slots: typeof slots === 'function' ? slots() : slots, owner: mine });
  });
}

function placeOf(cwd, name) {
  const common = commonDir(cwd);
  const id = createHash('sha1').update(common).digest('hex').slice(0, 10);
  return { root: path.dirname(common), dir: path.join(tmpdir(), `swarm-${id}-${name}.lock`) };
}

async function take(name, cmd, { cwd = process.cwd(), ticket, by, run = process.env[RUN_ENV] } = {}) {
  const t0 = Date.now();
  const { root, dir } = placeOf(cwd, name);
  const own = runName(run);
  const slots = () => lockSlots(cwd, name);
  const slotsOf = (key) => (name === 'gates' ? testSlots(root).runs?.[key] : null) ?? Infinity;
  const record = lockRecord({ name, cmd, cwd, ticket, by, run: own, t0 });
  let slot;
  try {
    slot = await acquire(dir, name, { slots, run: own, slotsOf, owner: { cmd }, onWait: record.wait });
  } finally {
    record.endWait();
  }
  record.taken(slot);
  return (code) => {
    leaveSlot(dir, slot);
    record.released(code);
  };
}

export async function agentSeat(cwd, { run, keepMs, pollMs = 1000, onWait }) {
  const { root, dir } = placeOf(cwd, 'agents');
  const slot = await acquire(dir, 'agents', {
    slots: () => agentsAtOnce(root),
    most: MAX_AGENTS,
    run: runName(run),
    owner: { keepMs },
    pollMs,
    quiet: true,
    onWait: () => onWait(agentsAtOnce(root)),
  });
  let left = false;
  return () => {
    if (!left) {
      left = true;
      leaveSlot(dir, slot);
    }
  };
}

export async function withLock(name, job, { cwd, ticket, by, run } = {}) {
  const release = await take(name, 'withLock', { cwd, ticket, by, run });
  try {
    return await job();
  } finally {
    release();
  }
}

export const TIMED_OUT = 124;
const KINDS = { gates: 'gate', tests: 'quick' };

const slashed = (text) => text.replaceAll('\\', '/');
const say = (text) => console.error(`[machines] ${text}`);

export function portable(args, cwd) {
  const base = `${slashed(path.resolve(cwd))}/`;
  return args.map((arg) => {
    const plain = slashed(arg);
    if (plain.toLowerCase().startsWith(base.toLowerCase())) {
      return plain.slice(base.length);
    }
    return existsSync(path.resolve(cwd, arg)) ? plain : arg;
  });
}

async function lockAway(name, args, { cwd, timeoutMin, ticket, by, announce }) {
  if (!KINDS[name] || !machinesServe(cwd)) {
    return null;
  }
  const cmd = shellJoin(portable(args, cwd), 'linux');
  const run = runName(process.env[RUN_ENV]);
  const runs = testSlots(path.dirname(commonDir(cwd))).runs;
  const job = { cwd, cmd, kind: KINDS[name], timeoutMs: timeoutMin * 60e3, ticket, by, run };
  const slotsOf = (key) => (name === 'gates' ? runs?.[key] : null) ?? Infinity;
  const result = await runOnMachines(
    { ...job, slotsOf },
    {
      newRecord: () => lockRecord({ name, cmd, cwd, ticket, by, run }),
      onOut: (chunk) => process.stdout.write(chunk),
      onLost: (machine, why) => say(`${machine.name} lost this run (${why}). It starts again somewhere else.`),
      onAside: (machine, why) =>
        say(
          `!!! ${machine.name} IS SET ASIDE: ${why} This run starts again somewhere else. See the Machines page. !!!`,
        ),
      onJudge: (machine) => say(`it failed. Checking whether ${machine.name} or this change is the cause`),
      onVerdict: say,
      onTaken: (machine) => {
        if (announce) {
          console.log(`${ON_MACHINE}${machine.name}`);
          console.log(LOCK_TAKEN);
        }
        say(`running on ${machine.name}`);
      },
    },
  );
  if (!result) {
    say('!!! NO TEST MACHINE ANSWERS: this run uses this PC !!!');
    if (announce) {
      console.log(ON_MACHINE);
    }
    return null;
  }
  if (result.kind === 'timeout') {
    console.error(`swarm lock: "${cmd}" ran over ${timeoutMin} min and was killed.`);
  }
  return result.kind === 'timeout' ? TIMED_OUT : result.code;
}

const flushed = async () =>
  await new Promise((resolve) => {
    process.stdout.write('', resolve);
  });

export async function lock(name, args, { timeoutMin = 0, ticket, by, announce = false } = {}) {
  const away = await lockAway(name, args, { cwd: process.cwd(), timeoutMin, ticket, by, announce });
  if (away !== null) {
    await flushed();
    process.exit(away);
  }
  const cmd = shellJoin(args);
  const release = await take(name, cmd, { ticket, by });
  if (announce) {
    console.log(LOCK_TAKEN);
  }
  process.on('SIGINT', () => {
    release();
    process.exit(130);
  });
  const closed = Promise.withResolvers();
  const child = spawn(cmd, {
    shell: true,
    stdio: 'inherit',
    windowsHide: true,
    env: ownCommandEnv(process.env),
  }).on('close', closed.resolve);
  let timedOut = false;
  const timer =
    timeoutMin > 0
      ? setTimeout(() => {
          timedOut = true;
          console.error(`swarm lock: "${cmd}" ran over ${timeoutMin} min and was killed.`);
          killTree(child);
        }, timeoutMin * 60e3)
      : null;
  const code = await closed.promise;
  clearTimeout(timer);
  const ended = timedOut ? TIMED_OUT : (code ?? 1);
  release(ended);
  process.exit(ended);
}
