// The catch-up of each parent (run `p<n>-catchup`) for the Web UI, from its state, log, stream and lock wait files.
// It is no ticket: it counts in no total of the parent.
import path from 'node:path';
import { changedMs, processAlive, readJson } from '../../runner/index.mjs';
import { lockWaits, waitsAhead } from '../../runner/commands/lockrecord.mjs';
import { catchUpMerger } from './webui-agents.mjs';
import { gateOf } from './webui-gate-progress.mjs';

/**
 * The phase is the step the runner is in (`merger` settles conflicts), or how the catch-up ended.
 * @typedef {'waiting' | 'deps' | 'merging' | 'merger' | 'gates' | 'resync' | 'land' | 'done' | 'failed' | 'died'
 *   } CatchUpPhase
 */

/** The steps the runner marks (`runner/merge/catchup.mjs`); a state with another step has the phase of its log. */
const PHASES = new Set(['deps', 'merging', 'merger', 'gates', 'resync', 'land']);

/** The log lines of the catch-up the row's ticker shows. */
const TICKER = 6;

const START = /^catch-up: merge (?<ref>\S+) into (?<base>\S+)/u;

/** The step a log line begins; the first match counts. */
const STEPS = [
  ['done', /^catch-up DONE/u],
  ['merger', /^catch-up conflicts:/u],
  ['gates', /^(?:catch-up merger:|check )/u],
  ['merging', /^catch-up: merge /u],
];

const stepOf = (text) => STEPS.find(([, re]) => re.test(text))?.[0];

/** The files shared with other live runs: the newest count of each, added up. Undefined with none. */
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

/** What a run may log between `joinPeers`, which writes its overlap first, and its start line. */
const BEFORE_START = /^(?:PEERS: |PEER |PAUSED |RESUMED |install shared deps )/u;

/**
 * Where the peer lines of the run that starts at line `start` begin. Its own `PEERS:` line, when it has one, leaves
 * out what a run before it got.
 */
function joinedAt(lines, start) {
  const before = lines.slice(0, start);
  const other = before.findLastIndex((l) => !BEFORE_START.test(l.text));
  const own = before.findLastIndex((l) => l.text.startsWith('PEERS: '));
  return Math.max(other + 1, own);
}

/** What the log says since the last start of the catch-up; the overlap also counts what `joinPeers` wrote. */
function logged(lines) {
  const start = lines.findLastIndex((l) => START.test(l.text));
  const from = Math.max(start, 0);
  const own = lines.slice(from);
  const last = own.findLast((l) => stepOf(l.text));
  const gate = own.findLast((l) => /^check (?:ok|failed)/u.test(l.text));
  return {
    ...START.exec(lines[start]?.text ?? '')?.groups,
    step: last ? stepOf(last.text) : 'merging',
    // A last gate line that failed, with no rerun, ends the catch-up.
    gateFailed: last !== undefined && last === gate && gate.text.startsWith('check failed ('),
    overlap: overlapOf(lines.slice(joinedAt(lines, from))),
  };
}

/** How the catch-up ended; null while it did not. */
function endOf({ state, log, live }) {
  if (state?.phase === 'done' || state?.phase === 'failed') {
    return state.phase;
  }
  // Until a rerun logs its merge line, the log ends with the run before: a running state overrules that end.
  const past = state?.phase === 'running' ? {} : log;
  if (past.step === 'done') {
    return 'done';
  }
  if (live) {
    return null;
  }
  return past.gateFailed ? 'failed' : 'died';
}

/** The merger at work, or null. A run that died with its merger leaves a stream that a later step must not show. */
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
  // The wait of the merger itself is not that of the catch-up: it has the merger phase.
  if (wait) {
    return 'waiting';
  }
  return PHASES.has(state?.step) ? state.step : log.step;
}

/** The steps of the state file, each `{ step, at, ms }`; `ms` is missing while the step runs. */
const stepsOf = (state) =>
  (Array.isArray(state?.steps) ? state.steps : []).filter((s) => s && typeof s.step === 'string');

/** The live gate of the catch-up from its progress file (label `catchup`), with the commands it runs. */
function gateFileOf({ root, run, phase, now, read = readJson }) {
  if (phase !== 'gates') {
    return {};
  }
  const progress = read(path.join(root, '.claude', 'swarm', 'gates', `${run.key}-catchup.json`));
  const gate = gateOf(progress, { step: 'gates', now });
  return gate ? { gate, cmds: progress.cmds.map((c) => String(c?.cmd ?? '')) } : {};
}

/** The text of the last log lines since the start of the catch-up, without their time. */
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

/**
 * The catch-up of parent `n` from its run `{ key, base, live, lines }`; `waits` are the lock waits by ticket. It
 * carries the `steps` of the state file, the `pass` of the merge (1 to 5), and while its phase is `gates` the live
 * `gate` of its progress file with its `cmds`.
 */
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

/**
 * By parent number, each parent of `features` or of a run: `{ catchUp }`, which is undefined with no catch-up files.
 * @param {{ root: string, runs: { key: string, base: string | null, live: boolean, lines: object[] }[],
 *   features?: { n: number }[], pidAlive?: (pid: number) => boolean, now?: number }} input
 */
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

/** The agents of the catch-up run `key` for the hive: its merger, or none. */
export function catchUpAgents(key, parents) {
  const n = /^p(?<n>\d+)-catchup$/u.exec(key)?.groups.n;
  const agent = n && parents[n]?.catchUp?.agent;
  return agent ? [agent] : [];
}
