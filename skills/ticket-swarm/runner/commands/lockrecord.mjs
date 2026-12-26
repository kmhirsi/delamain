import { appendFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { run } from '../../../update-gh-board/board.mjs';
import { listFiles, processAlive, readJson, readLines } from '../files.mjs';

export const commonDir = (cwd) =>
  realpathSync.native(path.resolve(cwd, run('git', ['rev-parse', '--git-common-dir'], { cwd })));

const swarmDir = (root) => path.join(root, '.claude', 'swarm');

let holds = 0;

const mainSwarmDir = (cwd) => swarmDir(path.dirname(commonDir(cwd)));

export const MAX_SLOTS = 16;
export const MAX_AGENTS = 32;
const DEFAULT_AGENTS = 16;
const DEFAULT_TESTS = 4;
export const maxTestFiles = () => availableParallelism() * 2;
export const RUN_ENV = 'SWARM_RUN';
export const runName = (key) => /^p\d+/u.exec(key ?? '')?.[0] ?? (key || null);

const valid = (n, most = MAX_SLOTS) => Number.isInteger(n) && n >= 1 && n <= most;

export function lockSlots(cwd, name) {
  const root = path.dirname(commonDir(cwd));
  if (name === 'gates') {
    const live = testSlots(root).gates;
    if (live !== undefined) {
      return live;
    }
  }
  const config = readJson(path.join(root, 'docs', 'agents', 'board.json'));
  const slots = config?.swarm?.lockSlots?.[name];
  return valid(slots) ? slots : name === 'tests' ? DEFAULT_TESTS : 1;
}

export function testSlots(root, read = readJson) {
  const file = read(path.join(swarmDir(root), 'test-slots.json'));
  const out = {};
  if (valid(file?.gates)) {
    out.gates = file.gates;
  }
  const files = file?.files;
  if (Number.isInteger(files) && files >= 1 && files <= maxTestFiles()) {
    out.files = files;
  }
  if (valid(file?.agents, MAX_AGENTS)) {
    out.agents = file.agents;
  }
  const runs = Object.entries(file?.runs ?? {}).filter(([, gates]) => valid(gates));
  if (runs.length > 0) {
    out.runs = Object.fromEntries(runs);
  }
  return out;
}

export const agentsAtOnce = (root, read = readJson) => testSlots(root, read).agents ?? DEFAULT_AGENTS;

function worktreeOwner(cwd) {
  const name = path.basename(run('git', ['rev-parse', '--show-toplevel'], { cwd }).trim());
  const found = /^(?:t(?<n>\d+)-(?<role>[a-z]+)|p(?<parent>\d+)-(?<catchup>catchup))$/u.exec(name)?.groups;
  if (!found) {
    return { ticket: null, role: null };
  }
  return { ticket: Number(found.n ?? found.parent), role: found.role ?? found.catchup };
}

function attempt(write, retry = true) {
  try {
    return write();
  } catch (error) {
    if (retry && error.code === 'EEXIST') {
      return attempt(write, false);
    }
    console.error(`[lock] the wait was not recorded: ${error.message}`);
    return null;
  }
}

export function lockRecord({ name, cmd, cwd, ticket, by = 'agent', run: key = null, t0 = Date.now() }) {
  const dir = attempt(() => mainSwarmDir(cwd));
  const own = by === 'runner' ? null : attempt(() => worktreeOwner(cwd));
  const who = { ticket: Number(ticket) || own?.ticket || null, by, role: own?.role ?? null, ...(key && { run: key }) };
  const waitFile = dir && path.join(dir, 'lock-wait', `${process.pid}.json`);
  holds += 1;
  const heldFile = dir && path.join(dir, 'lock-held', `${process.pid}-${holds}.json`);
  const madeAt = performance.now();
  let waiting = false;
  let waitedMs = 0;
  let takenAt = 0;
  let slot = 0;
  let on = {};
  const endWait = () => {
    if (waiting) {
      attempt(() => rmSync(waitFile, { force: true }));
    }
  };
  return {
    role: who.role,
    wait() {
      if (waiting || !waitFile) {
        return;
      }
      waiting = true;
      attempt(() => {
        mkdirSync(path.dirname(waitFile), { recursive: true });
        const since = new Date(t0).toISOString();
        writeFileSync(waitFile, JSON.stringify({ name, ...who, since }));
      });
    },
    endWait,
    taken(takenSlot, machine = null) {
      slot = takenSlot;
      on = machine ? { machine } : {};
      takenAt = performance.now();
      waitedMs = waiting ? Math.round(takenAt - madeAt) : 0;
      endWait();
      if (heldFile) {
        attempt(() => {
          mkdirSync(path.dirname(heldFile), { recursive: true });
          const since = new Date().toISOString();
          writeFileSync(heldFile, JSON.stringify({ name, ...who, ...on, slot, since }));
        });
      }
    },
    released(code) {
      if (!dir) {
        return;
      }
      attempt(() => rmSync(heldFile, { force: true }));
      attempt(() => {
        mkdirSync(dir, { recursive: true });
        const heldMs = Math.round(performance.now() - takenAt);
        const line = { t: new Date().toISOString(), name, ...who, ...on, slot, waitedMs, heldMs, cmd, code };
        appendFileSync(path.join(dir, 'locks.jsonl'), `${JSON.stringify(line)}\n`);
      });
    },
  };
}

export const lockLines = (root) => readLines(path.join(swarmDir(root), 'locks.jsonl'));

export function runnerWaits(cwd, ticket) {
  try {
    return readLines(path.join(mainSwarmDir(cwd), 'locks.jsonl'))
      .filter((r) => r.by === 'runner' && r.ticket === ticket)
      .reduce((sum, r) => sum + (Number(r.waitedMs) || 0), 0);
  } catch {
    return 0;
  }
}

export function waitTotals(lines, n) {
  const mine = lines.filter((r) => r.ticket === n);
  if (mine.length === 0) {
    return null;
  }
  const of = (by) => mine.filter((r) => r.by === by).reduce((sum, r) => sum + (Number(r.waitedMs) || 0), 0);
  return { runnerMs: of('runner'), agentMs: of('agent') };
}

export function lockWaits(root, pidAlive = processAlive, read = readJson) {
  const dir = path.join(swarmDir(root), 'lock-wait');
  const waits = new Map();
  for (const file of listFiles(dir)) {
    const wait = read(path.join(dir, file));
    const pid = Number(path.parse(file).name);
    if (wait?.ticket && pidAlive(pid) && !(waits.get(wait.ticket)?.since <= wait.since)) {
      waits.set(wait.ticket, { name: wait.name, since: wait.since });
    }
  }
  return waits;
}

function liveRecords(root, kind, name, pidAlive, read = readJson) {
  const dir = path.join(swarmDir(root), `lock-${kind}`);
  return listFiles(dir)
    .map((file) => ({ record: read(path.join(dir, file)), pid: Number.parseInt(path.parse(file).name, 10) }))
    .filter(({ record, pid }) => record?.name === name && typeof record.since === 'string' && pidAlive(pid))
    .map(({ record }) => record)
    .toSorted((a, b) => a.since.localeCompare(b.since));
}

export function waitsAhead(root, { name, since }, pidAlive = processAlive, read = readJson) {
  const held = liveRecords(root, 'held', name, pidAlive, read);
  const waits = liveRecords(root, 'wait', name, pidAlive, read).filter((wait) => wait.since < since);
  return [...held, ...waits].map((record) => record.ticket ?? null);
}

export const lockHolds = (root, name, pidAlive = processAlive, read = readJson) =>
  liveRecords(root, 'held', name, pidAlive, read);

export const agentLockWaits = (root, pidAlive = processAlive, read = readJson) => {
  const dir = path.join(swarmDir(root), 'lock-wait');
  return listFiles(dir)
    .map((file) => ({ record: read(path.join(dir, file)), pid: Number.parseInt(path.parse(file).name, 10) }))
    .filter(({ record, pid }) => record?.by !== 'runner' && typeof record?.since === 'string' && pidAlive(pid))
    .map(({ record }) => record)
    .toSorted((a, b) => a.since.localeCompare(b.since));
};
