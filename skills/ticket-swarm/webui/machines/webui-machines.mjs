import { homedir } from 'node:os';
import path from 'node:path';
import {
  downOf,
  gateCommand,
  swarmHere,
  gateMsOf,
  listMachines,
  myName,
  readRunLog,
  repoKey,
  seatsNow,
  setupCommand,
  STEPS,
  trialOf,
  waitingCount,
} from '../../runner/interface-commands.mjs';
import { gateOf } from '../model/webui-gate-progress.mjs';

const HOUR = 3600e3;
const COUNTS_FROM = 10;
const SHOWN_LINES = 40;

export function factsOf({ cmd = '', t, startedAt = t, expectMs = 0, done = 0, total = 0 }, now) {
  const mode = total > 0 ? 'count' : expectMs > 0 ? 'estimate' : 'unknown';
  const progress = { cmds: [{ cmd, state: 'run' }], startedAt, cmdStartedAt: startedAt, mode, done, total, expectMs };
  const { pct, eta: counted, elapsedMs } = gateOf(progress, { step: 'gates', now });
  const early = mode === 'count' && pct < COUNTS_FROM;
  const expected = expectMs > elapsedMs ? expectMs - elapsedMs : undefined;
  const eta = early ? expected : counted;
  return { mode, pct, done, total, elapsedMs, ...(eta !== undefined && { eta }) };
}

const repoName = (key) => String(key).replace(/-[\da-f]{10}$/u, '');

const runNow = (repo, now) => (seat) => ({
  slot: seat.slot,
  ticket: seat.ticket ?? null,
  role: seat.role ?? seat.by ?? null,
  cmd: seat.cmd ?? '',
  repo: seat.repo === repo ? null : repoName(seat.repo),
  gate: factsOf({ cmd: seat.cmd, t: seat.t, expectMs: seat.expectMs ?? 0, ...seat.progress }, now),
});

const runPast = ({ at, spanMs = 0, slot = 0, ticket = null, role = null, by = null, cmd, result }) => ({
  at,
  ms: spanMs,
  slot,
  ticket,
  role: role ?? by,
  cmd,
  result,
});

function lanesOf(machine, { repo, recent, home, now }) {
  const mine = recent.filter((r) => r.machine === machine.id);
  const look = (kind) => ({
    now: seatsNow(machine.id, kind, home).map(runNow(repo, now)),
    past: mine.filter((r) => r.kind === kind).map(runPast),
  });
  const [gates, files] = [look('gate'), look('quick')];
  const places = Math.max(machine.repos?.[repo]?.gates ?? 1, ...gates.now.map((r) => r.slot + 1));
  return [
    ...Array.from({ length: places }, (_, slot) => ({
      kind: 'gate',
      now: gates.now.filter((r) => r.slot === slot),
      past: gates.past.filter((r) => r.slot === slot),
    })),
    { kind: 'quick', ...files },
  ];
}

function trialView(trial, now) {
  const {
    step = 0,
    startedAt,
    gates = [],
    tries = [],
    why = null,
    detail = '',
    files = [],
    state,
    aside = false,
  } = trial;
  return {
    aside,
    state,
    step,
    startedAt,
    why,
    detail,
    files,
    tries,
    gates: gates.filter(Boolean).map((gate) => factsOf(gate, now)),
  };
}

function stateOf({ ready, down, trial }) {
  if (trial?.state === 'run') {
    return 'trial';
  }
  if (trial?.state === 'fail') {
    return 'fail';
  }
  if (down) {
    return 'down';
  }
  return ready ? 'ready' : 'new';
}

const settingView = (setting) => setting && { ...setting, lines: setting.lines.slice(-SHOWN_LINES) };

function machineView(machine, facts) {
  const { repo, runs, home, now, sent, settings } = facts;
  const here = machine.repos?.[repo];
  const down = downOf(machine.id, home);
  const trial = trialOf(machine.id, home);
  const state = stateOf({ ready: here?.ok === true, down, trial });
  const { id, name, host, port, os, cpus = null, memoryGb = null } = machine;
  return {
    id,
    name,
    host,
    port,
    os,
    cpus,
    memoryGb,
    state,
    known: Boolean(machine.hostKey),
    joined: here?.ok === true,
    gateMs: here?.ok ? gateMsOf(machine, repo, runs) : null,
    down: down && { since: down.since, why: down.why },
    trial: trial && trialView(trial, now),
    sent: sent.get(id) ?? null,
    setup: setupCommand(os),
    user: machine.user ?? myName(),
    setting: settingView(settings(id)),
    lanes: lanesOf(machine, facts),
  };
}

function keyOf(root) {
  try {
    return repoKey(root);
  } catch {
    return path.basename(root);
  }
}

function commandOf(root) {
  try {
    return gateCommand(swarmHere(root));
  } catch {
    return null;
  }
}

export function machinesBrief({ root, home = homedir() }) {
  const all = listMachines(home);
  if (all.length === 0) {
    return null;
  }
  const repo = keyOf(root);
  const states = all.map((machine) => {
    const ready = machine.repos?.[repo]?.ok === true;
    return stateOf({ ready, down: downOf(machine.id, home), trial: trialOf(machine.id, home) });
  });
  const count = (state) => states.filter((s) => s === state).length;
  const places = all.reduce((sum, m, i) => sum + (states[i] === 'ready' ? (m.repos[repo].gates ?? 1) : 0), 0);
  return { places, ready: count('ready'), down: count('down'), failed: count('fail'), trials: count('trial') };
}

export function machinesModel({ root, home, sent = new Map(), settings = () => null, now = Date.now() }) {
  const repo = keyOf(root);
  const log = readRunLog(home);
  const recent = log.filter((r) => r.at + (r.spanMs ?? 0) > now - HOUR);
  const facts = { repo, home, now, sent, settings, runs: log, recent };
  const machines = listMachines(home)
    .toReversed()
    .map((machine) => machineView(machine, facts));
  const joined = machines.filter((m) => m.state === 'ready').flatMap((m) => m.lanes.filter((l) => l.kind === 'gate'));
  return {
    now,
    steps: STEPS,
    command: commandOf(root),
    machines,
    places: joined.length,
    busy: joined.filter((lane) => lane.now.length > 0).length,
    waits: { gates: waitingCount(repo, 'gate', home), files: waitingCount(repo, 'quick', home) },
    home: recent
      .filter((r) => r.result === 'home' && r.repo === repo)
      .map(({ at, ticket, kind }) => ({ at, ticket, kind })),
  };
}
