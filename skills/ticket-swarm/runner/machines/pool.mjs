import { mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { fullRuns, holders, inQueue, leaveSlot, runsIn, slotDir, takeSlot } from '../commands/slot-queue.mjs';
import { writeAtomic } from '../files.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { lineSplitter, parseProgress } from '../merge/gate-progress.mjs';
import { judge, setAside, verdictText } from './judge.mjs';
import { expectedMs, pickMachine } from './pick.mjs';
import { runRemote } from './remote-run.mjs';
import { setupOf, swarmAt } from './request.mjs';
import { gitAt, snapshot } from './snapshot.mjs';
import { sshDial } from './ssh.mjs';
import {
  cooling,
  downOf,
  machinesHome,
  markDown,
  markUp,
  readRunLog,
  readyMachines,
  recordRun,
  repoKey,
  seatDir,
  trialOf,
} from './store.mjs';

const MOST = 16;
const KEEP_OUT = 2e6;
const SPARE_MS = 10 * 60e3;

export const seatsOf = (machine, repo, kind) => machine.repos?.[repo]?.[kind === 'gate' ? 'gates' : 'quick'] ?? 1;

export function jobsOf(machine, kind) {
  const cpus = machine.cpus ?? 4;
  return kind === 'gate' ? cpus : Math.max(1, Math.floor(cpus / 4));
}

function choose({ repo, kind, failed, home, run, slotsOf, owner }, isNext) {
  const testing = (m) => trialOf(m.id, home)?.state === 'run';
  const up = readyMachines(repo, home).filter((m) => !failed.has(m.id) && !cooling(downOf(m.id, home)) && !testing(m));
  if (up.length === 0) {
    return { machine: null };
  }
  const seats = up.map((machine) => {
    const dir = seatDir(machine.id, kind, home);
    return { machine, dir, busy: holders(dir, MOST) };
  });
  const names = seats.flatMap(({ dir, busy }) => runsIn(dir, busy));
  if (!isNext(fullRuns(names, slotsOf))) {
    return null;
  }
  const free = seats.filter(({ machine, busy }) => busy.filter(Boolean).length < seatsOf(machine, repo, kind));
  const runs = readRunLog(home);
  const machine = pickMachine(
    free.map((seat) => seat.machine),
    { repo, runs },
  );
  if (!machine) {
    return null;
  }
  const { dir, busy } = free.find((seat) => seat.machine === machine);
  const mine = {
    ...owner,
    ...(run && { run }),
    expectMs: expectedMs({ machine: machine.id, repo, cmd: owner.cmd }, runs),
  };
  mkdirSync(path.dirname(dir), { recursive: true });
  const slot = takeSlot(dir, {
    busy,
    slots: seatsOf(machine, repo, kind),
    owner: { ...mine, pid: process.pid, t: Date.now() },
  });
  return slot === null ? null : { machine, dir, slot };
}

export function progressTo(file, now = Date.now) {
  const seen = { done: 0, total: 0 };
  let last = 0;
  return lineSplitter((line) => {
    const event = parseProgress(line);
    if (!event) {
      return;
    }
    Object.assign(seen, event.total && { total: event.total }, event.done && { done: event.done });
    if (now() - last >= 1000 || seen.done === seen.total) {
      last = now();
      try {
        writeAtomic(file, JSON.stringify(seen));
      } catch {}
    }
  });
}

const RESULTS = { machine: 'lost', left: 'lost', timeout: 'timeout' };
const TIMED_OUT = 124;
const codeOf = ({ kind, code }) => (kind === 'timeout' ? TIMED_OUT : (code ?? undefined));
export const resultName = ({ kind, code }) => RESULTS[kind] ?? (code === 0 ? 'ok' : 'fail');

async function attempt(seat, job, { home, dial, onOut, onJudge, record, sha, folder, setup }) {
  const { machine, dir, slot } = seat;
  const { cwd, repo, cmd, kind, limitMs, ticket, by, run } = job;
  record.taken(slot, machine.id);
  let ended;
  let out = '';
  const at = Date.now();
  const line = dial(machine, home);
  const order = {
    sha,
    folder,
    limitMs,
    jobs: jobsOf(machine, kind),
    seat: `${hostname()}-${kind}-${slot}`,
    ...setup,
  };
  const progress = progressTo(path.join(slotDir(dir, slot), 'progress.json'));
  try {
    const result = await runRemote(
      line,
      { cwd, repo, cmd, ...order },
      {
        onOut: (chunk) => {
          progress(chunk);
          out = `${out}${chunk}`.slice(-KEEP_OUT);
          onOut(chunk);
        },
      },
    );
    const isRed = kind === 'gate' && result.kind === 'test' && result.code !== 0;
    if (isRed) {
      onJudge(machine);
    }
    const verdict = isRed ? await judge({ machine, job, order, out, home, dial: line }) : null;
    const isMachine = verdict?.by === 'machine';
    ended = isMachine ? undefined : codeOf(result);
    const who = { ticket: ticket ? Number(ticket) : null, by, role: record.role, run };
    const { sendMs, readyMs = 0, testMs = 0 } = result;
    const entry = { at, machine: machine.id, repo, kind, slot, ...who, cmd, sha, sendMs, readyMs, ms: testMs };
    recordRun({ ...entry, spanMs: Date.now() - at, result: isMachine ? 'lost' : resultName(result) }, home);
    return { ...result, verdict };
  } finally {
    leaveSlot(dir, slot);
    record.released(ended);
  }
}

export async function runOnMachines(job, options) {
  const { cwd, cmd, kind, timeoutMs = 0, ticket, by, run = null, slotsOf = () => Infinity } = job;
  const { newRecord, home, dial = sshDial, pollMs = 1000 } = options;
  const { onTaken = () => {}, onOut = () => {}, onLost = () => {} } = options;
  const { onJudge = () => {}, onVerdict = () => {}, onAside = () => {} } = options;
  const repo = repoKey(cwd);
  if (readyMachines(repo, home).length === 0) {
    return null;
  }
  const since = Date.now();
  const limitMs = timeoutMs || 2 * 60 * 60e3;
  const failed = new Set();
  const owner = { cmd, repo, kind, ticket: ticket ? Number(ticket) : null, by, keepMs: 2 * limitMs + SPARE_MS };
  const queue = path.join(machinesHome(home), 'queue', `${repo}-${kind}`);
  const [sha, folder] = [await snapshot(cwd), await gitAt(cwd, ['rev-parse', '--show-prefix'])];
  const setup = await setupOf(cwd, sha, await swarmAt(cwd, sha));
  for await (const _ of loopWhile()) {
    const record = newRecord();
    let seat;
    try {
      seat = await inQueue(queue, { run, since, pollMs, onWait: record.wait }, (isNext) =>
        choose({ repo, kind, failed, home, run, slotsOf, owner: { ...owner, role: record.role } }, isNext),
      );
    } finally {
      record.endWait();
    }
    const { machine } = seat;
    if (!machine) {
      recordRun({ at: Date.now(), machine: null, repo, kind, ticket: owner.ticket, by, cmd, result: 'home' }, home);
      return null;
    }
    onTaken(machine);
    const result = await attempt(
      seat,
      { ...job, repo, limitMs },
      { home, dial, onOut, onJudge, record, sha, folder, setup },
    );
    const { verdict } = result;
    if (verdict?.by === 'machine') {
      setAside(machine, { repo, home }, verdict);
      failed.add(machine.id);
      onAside(machine, verdict.why);
      continue;
    }
    if (verdict) {
      onVerdict(verdictText(verdict, machine.name));
    }
    if (result.kind === 'test' || result.kind === 'timeout') {
      markUp(machine.id, home);
      return { ...result, machine: machine.id };
    }
    failed.add(machine.id);
    markDown(machine.id, result.why ?? 'It lost the run.', home);
    onLost(machine, result.why ?? 'It lost the run.');
  }
}
