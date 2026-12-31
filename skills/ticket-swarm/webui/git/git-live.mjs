import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pauseModel } from '../../runner/interface-decisions.mjs';
import {
  CATCH_UP_WORKTREE,
  TICKET_BRANCH,
  TICKET_WORKTREE,
  busyTickets,
  processAlive,
  readJson,
  readRuns,
  realDir,
  runnerLive,
  unknownHeldRun,
} from '../../runner/interface-files.mjs';

const ENDED = new Set(['done', 'closed']);
const LOCK_PID = /\bpid (?<pid>\d+)\b/u;

const inside = (dir, folder) => {
  const from = path.relative(folder, dir);
  return from === '' || (!from.startsWith('..') && !path.isAbsolute(from));
};

export function sessionsOf(home, alive = processAlive) {
  const dir = path.join(home, '.claude', 'sessions');
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => /^\d+\.json$/u.test(name));
  } catch {
    return [];
  }
  return names
    .map((name) => readJson(path.join(dir, name)))
    .filter((one) => typeof one?.cwd === 'string' && Number.isInteger(one.pid) && alive(one.pid))
    .map(({ pid, cwd, name = '', status = '' }) => ({ pid, cwd: realDir(cwd), name, status }));
}

export function lockOf(reason, alive = processAlive) {
  if (reason === null || reason === undefined) {
    return null;
  }
  const pid = Number(LOCK_PID.exec(reason)?.groups.pid) || null;
  return { reason, left: pid !== null && !alive(pid) };
}

function ticketOf(place) {
  const named = TICKET_WORKTREE.exec(place.name)?.groups;
  const found = named ?? TICKET_BRANCH.exec(place.branch ?? '')?.groups;
  return found ? { n: Number(found.n), role: (found.role ?? 'merge').split('-')[0] } : null;
}

export function swarmOf(root, now = new Date()) {
  const dir = path.join(root, '.claude', 'swarm');
  const runs = readRuns(dir);
  const pauses = new Map(runs.filter((run) => run.held).map((run) => [run.key, pauseModel(dir, run.key, now)]));
  return { dir, runs, busy: busyTickets(dir, runs), unknown: unknownHeldRun(dir), pauses };
}

export function agentOf(swarm, place) {
  const parent = CATCH_UP_WORKTREE.exec(place.name)?.groups.n;
  if (parent) {
    const beat = readJson(path.join(swarm.dir, `p${parent}-catchup.alive`));
    return runnerLive(beat) || swarm.unknown
      ? { role: 'merger', ticket: Number(parent), feature: Number(parent), state: 'working' }
      : null;
  }
  const end = swarm.runs.find((run) => run.held && place.name === `${run.key}-end`);
  if (end) {
    return { role: 'demonstrator', ticket: null, feature: null, key: end.key, state: 'working' };
  }
  const ticket = ticketOf(place);
  if (!ticket) {
    return null;
  }
  const run =
    swarm.runs.find((one) => one.held && one.tickets[ticket.n]) ?? swarm.runs.find((one) => one.tickets[ticket.n]);
  const about = {
    role: ticket.role,
    ticket: ticket.n,
    key: run?.key ?? null,
    feature: Number(/^parent\/(?<n>\d+)$/u.exec(run?.base ?? '')?.groups.n) || null,
  };
  if (swarm.busy.has(ticket.n) || swarm.unknown) {
    const cut = swarm.pauses.get(run?.key)?.mode === 'hard';
    return { ...about, state: cut ? 'paused' : 'working' };
  }
  const ended = ENDED.has(run?.tickets[ticket.n]?.phase);
  return { ...about, state: ended ? 'done' : 'stopped' };
}

export function liveOf({ root, home, places, swarm = swarmOf(root), sessions = sessionsOf(home) }) {
  const deepest = places.toSorted((a, b) => b.path.length - a.path.length);
  const at = new Map();
  for (const one of sessions) {
    const place = deepest.find((x) => inside(one.cwd, realDir(x.path)));
    if (place) {
      at.set(place.id, [...(at.get(place.id) ?? []), { pid: one.pid, name: one.name, status: one.status }]);
    }
  }
  return new Map(
    places.map((place) => [
      place.id,
      {
        agent: ['worktree', 'main'].includes(place.kind) ? agentOf(swarm, place) : null,
        sessions: at.get(place.id) ?? [],
      },
    ]),
  );
}

export const isBusy = (agent) => agent?.state === 'working';

export function heldBases(swarm) {
  return new Map(
    swarm.runs
      .filter((run) => run.held && run.base)
      .map((run) => [run.base, Number(/^parent\/(?<n>\d+)$/u.exec(run.base)?.groups.n) || run.key]),
  );
}
