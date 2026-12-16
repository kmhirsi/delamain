import path from 'node:path';
import { changedMs, processAlive, readJson, lockWaits, waitsAhead } from '../../runner/interface-files.mjs';
import { catchUpMerger } from './webui-agents.mjs';
import { gateOf } from './webui-gate-progress.mjs';

const PHASES = new Set(['deps', 'merging', 'merger', 'gates', 'resync', 'land']);

const TICKER = 6;

const START = /^catch-up: merge (?<ref>\S+) into (?<base>\S+)/u;

const STEPS = [
  ['done', /^catch-up DONE/u],
  ['merger', /^catch-up conflicts:/u],
  ['gates', /^(?:catch-up merger:|check )/u],
  ['merging', /^catch-up: merge /u],
];

const stepOf = (text) => STEPS.find(([, re]) => re.test(text))?.[0];

function overlapOf(lines) {
  const counts = new Map();
  for (const l of lines) {
    const found = /^PEER overlap: (?<key>\S+) (?<count>\d+) files/u.exec(l.text)?.groups;
    if (found) {
      counts.set(found.key, Number(found.count));
    }
  }
  return counts.size > 0 ? [...counts.values()].reduce((sum, n) => sum + n, 0) : undefined;
}

const BEFORE_START = /^(?:PEERS: |PEER |PAUSED |RESUMED |install shared deps )/u;

function joinedAt(lines, start) {
  const before = lines.slice(0, start);
  const other = before.findLastIndex((l) => !BEFORE_START.test(l.text));
  const own = before.findLastIndex((l) => l.text.startsWith('PEERS: '));
  return Math.max(other + 1, own);
}

function logged(lines) {
  const start = lines.findLastIndex((l) => START.test(l.text));
  const from = Math.max(start, 0);
  const own = lines.slice(from);
  const last = own.findLast((l) => stepOf(l.text));
  const gate = own.findLast((l) => /^check (?:ok|failed)/u.test(l.text));
  return {
    ...START.exec(lines[start]?.text ?? '')?.groups,
    step: last ? stepOf(last.text) : 'merging',
    gateFailed: last !== undefined && last === gate && gate.text.startsWith('check failed ('),
    overlap: overlapOf(lines.slice(joinedAt(lines, from))),
  };
}

function endOf({ state, log, live }) {
  if (state?.phase === 'done' || state?.phase === 'failed') {
    return state.phase;
  }
  const past = state?.phase === 'running' ? {} : log;
  if (past.step === 'done') {
    return 'done';
  }
  if (live) {
    return null;
  }
  return past.gateFailed ? 'failed' : 'died';
}

function mergerOf({ root, run, n, state }) {
  return !state?.step || state.step === 'merger' ? catchUpMerger({ root, run, n, state }) : null;
}

function phaseOf({ end, merger, wait, state, log }) {
  if (end) {
    return end;
  }
  if (merger) {
    return 'merger';
  }
  if (wait) {
    return 'waiting';
  }
  return PHASES.has(state?.step) ? state.step : log.step;
}

const stepsOf = (state) =>
  (Array.isArray(state?.steps) ? state.steps : []).filter((s) => s && typeof s.step === 'string');

function gateFileOf({ root, run, phase, now, read = readJson }) {
  if (phase !== 'gates') {
    return {};
  }
  const progress = read(path.join(root, '.claude', 'swarm', 'gates', `${run.key}-catchup.json`));
  const gate = gateOf(progress, { step: 'gates', now });
  return gate ? { gate, cmds: progress.cmds.map((c) => String(c?.cmd ?? '')) } : {};
}

function tickerOf(lines) {
  const start = Math.max(
    0,
    lines.findLastIndex((l) => START.test(l.text)),
  );
  return lines
    .slice(start)
    .slice(-TICKER)
    .map((l) => l.text);
}

export function catchUpOf({
  root,
  n,
  run,
  waits = new Map(),
  pidAlive = processAlive,
  now = Date.now(),
  read = readJson,
}) {
  const file = (ext) => path.join(root, '.claude', 'swarm', `${run.key}.${ext}`);
  const state = readJson(file('json'));
  const log = logged(run.lines);
  const end = endOf({ state, log, live: run.live });
  const wait = end ? undefined : waits.get(n);
  const merger = end ? null : mergerOf({ root, run, n, state });
  const phase = phaseOf({ end, merger, wait, state, log });
  const ahead = wait && waitsAhead(root, wait, pidAlive, read);
  const written = changedMs(file('log')) || changedMs(file('json')) || changedMs(file('alive'));
  const since = phase === 'waiting' ? wait.since : (!end && state?.stepAt) || new Date(written).toISOString();
  const ref = state?.ref ?? log.ref;
  const { gate, cmds } = gateFileOf({ root, run, phase, now, read });
  return {
    phase,
    since,
    steps: stepsOf(state),
    pass: Number(state?.pass) || 1,
    ...(gate && { gate, cmds }),
    ...(state?.newCommits !== undefined && { newCommits: state.newCommits }),
    ...(state?.sha && { sha: state.sha }),
    lines: tickerOf(run.lines),
    ...(wait && { waitingOn: { ...wait, ahead: ahead.length, tickets: ahead.filter(Boolean) } }),
    ...(log.overlap !== undefined && { overlap: log.overlap }),
    ...(state?.failedTests?.length > 0 && phase === 'failed' && { failedTests: state.failedTests }),
    ...(merger && { agent: merger }),
    ...(ref && { ref }),
    base: run.base ?? log.base ?? `parent/${n}`,
    ...(state?.commits !== undefined && { commits: state.commits }),
    ...(phase === 'failed' && state?.reason && { reason: state.reason }),
    ...(phase === 'failed' && state?.tail && { tail: state.tail }),
  };
}

export function parentsModel({
  root,
  runs,
  features = [],
  pidAlive = processAlive,
  now = Date.now(),
  read = readJson,
}) {
  const waits = lockWaits(root, pidAlive, read);
  const parents = Object.fromEntries(features.map((f) => [f.n, { catchUp: undefined }]));
  for (const run of runs) {
    const found = /^p(?<n>\d+)(?<catchup>-catchup)?$/u.exec(run.key)?.groups;
    if (found?.catchup) {
      const n = Number(found.n);
      parents[n] = { catchUp: catchUpOf({ root, n, run, waits, pidAlive, now, read }) };
    } else if (found) {
      parents[found.n] ??= { catchUp: undefined };
    }
  }
  return parents;
}

export function catchUpAgents(key, parents) {
  const n = /^p(?<n>\d+)-catchup$/u.exec(key)?.groups.n;
  const agent = n && parents[n]?.catchUp?.agent;
  return agent ? [agent] : [];
}
