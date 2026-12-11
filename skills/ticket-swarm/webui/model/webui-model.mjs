// The view model of the swarm Web UI, built from the files in `.claude/swarm/`. Git and board data come in as
// arguments.
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig, STATUSES } from '../../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { agentList, liveRuns, pauseModel, slotsModel, worktreeOf } from './webui-agents.mjs';
import { changedMs, processAlive, readJson, readLines, readText, runKeys, runnerLive } from '../../runner/files.mjs';
import { catchUpAgents, parentsModel } from './webui-catchup.mjs';
import { barsModel } from './webui-hive.mjs';
import { orchestratorsModel } from '../orchestrators/webui-orch-model.mjs';
import { allDecisions } from '../../runner/pause/decisions.mjs';
import { openStarts, optimizerRows, readEvents } from '../../runner/optimizer/optimizer-events.mjs';
import { STOPPED } from '../../runner/ladder/ladder.mjs';
import {
  MAX_SLOTS,
  agentLockWaits,
  lockHolds,
  lockLines,
  lockWaits,
  testSlots,
  waitTotals,
  waitsAhead,
} from '../../runner/commands/lockrecord.mjs';
import {
  alertId,
  events,
  failures,
  logLines,
  rerunCommand,
  startedAt,
  ticketAlerts,
  unfinished,
} from '../../runner/run-files/runlog.mjs';
import { stampTime } from '../../runner/pause/decisions.mjs';
import { statSync } from 'node:fs';
import { architectureFile, readArchitecture } from '../../health/architecture/architecture.mjs';
import { placesOf } from '../codebase/webui-places.mjs';
import { featuresAndInbox } from '../inbox/webui-inbox.mjs';
import { leftoverWarnings } from './webui-leftovers.mjs';
import { providerInfo, providerStatus } from './webui-providers.mjs';
import { planUsageModel, rosterModel, usageModel } from './webui-usage.mjs';
import { gateOf } from './webui-gate-progress.mjs';
import { backupOf } from '../../runner/ladder/backup.mjs';
import { runPipeline, ticketModel, ticketStates } from './webui-ticket.mjs';

/** @typedef {import('../../runner/pause/peers.mjs').Peer} Peer */

/** @typedef {import('../../runner/run-files/gitparse.mjs').Worktree} Worktree */

/**
 * True when nobody waits for this run: no runner, and its parent issue is closed. A run with no parent is old
 * when each of its tickets is finished.
 */
function isOld(key, tickets, { live, closed }) {
  if (live) {
    return false;
  }
  const parent = /^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n;
  if (parent) {
    return closed.has(Number(parent));
  }
  const all = Object.values(tickets);
  return all.length > 0 && all.every((T) => T.phase === 'done' || T.phase === 'closed');
}

/**
 * Lock wait `wait` with its place in line: `ahead`, the count of the waits before it, `queue`, their tickets (null
 * for one with none), `holder`, who holds the lock now (`testing` when it is the runner); null with no holder, and
 * `waitedMs`, how long it waited by the time `at` of the snapshot.
 */
function inLine(root, wait, pidAlive, at, read) {
  const holds = lockHolds(root, wait.name, pidAlive, read);
  const queue = waitsAhead(root, wait, pidAlive, read).slice(holds.length);
  const [first] = holds;
  const holder = first
    ? { ticket: first.ticket ?? null, role: first.role ?? null, testing: first.by === 'runner' }
    : null;
  const since = Date.parse(wait.since);
  const waitedMs = Number.isFinite(at) && Number.isFinite(since) ? Math.max(0, at - since) : undefined;
  return { ...wait, ahead: queue.length, queue, holder, ...(waitedMs !== undefined && { waitedMs }) };
}

/** The live lock waits of the agents of the repo at `root`, each with its place in line. */
const agentWaitsOf = (root, pidAlive, at, read) =>
  agentLockWaits(root, pidAlive, read).map((wait) => {
    const { ahead, waitedMs } = inLine(root, wait, pidAlive, at, read);
    const lockWait = { name: wait.name, since: wait.since, ahead, ...(waitedMs !== undefined && { waitedMs }) };
    return { ticket: wait.ticket ?? null, role: wait.role ?? null, lockWait };
  });

/** `agents`, each that waits for a lock with its `lockWait` and the state `lock`. */
function withAgentWaits(agents, waits = []) {
  return agents.map((a) => {
    const wait = waits.find((w) => a.ticket && w.ticket === a.ticket && (!w.role || w.role === a.role));
    if (!wait || a.state === 'free') {
      return a;
    }
    return { ...a, lockWait: wait.lockWait, ...(a.state !== 'paused' && { state: 'lock' }) };
  });
}

/** `tickets`, each with the lock wait it is in and the total it waited, from the records of `locks`. */
function withLocks(tickets, { waits, lines, root, pidAlive, at, read }) {
  return Object.fromEntries(
    Object.entries(tickets).map(([n, T]) => {
      const found = waits.get(Number(n));
      const lockWait = found && (root ? inLine(root, found, pidAlive, at, read) : found);
      const waited = waitTotals(lines, Number(n));
      return [n, { ...T, ...(lockWait && { lockWait }), ...(waited && { waited }) }];
    }),
  );
}

/** `swarm.diedGraceSec` by default: a run that started this short ago may still have no heartbeat. */
const DIED_GRACE_SEC = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the process of the orchestrator of run `key` runs; false when it ended; null with no orchestrator. */
function orchestratorLive(dir, key, pidAlive) {
  const parent = /^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n;
  const record = parent ? readJson(path.join(dir, 'orch', `p${parent}.json`)) : null;
  return record ? Boolean(record.pid) && pidAlive(record.pid) : null;
}

/** True when the last start line is at most `graceMs` old. Its stamp has no date, so an old log is never young. */
function justStarted({ lines, logFile, now, graceMs }) {
  const stamp = startedAt(lines);
  return Boolean(stamp) && now - changedMs(logFile) < DAY_MS && now - Date.parse(stampTime(stamp, now)) <= graceMs;
}

/**
 * What a run that stopped with no end line is: `died`, or within the grace of a restart. It is `restarting` when a
 * live orchestrator restarts it. A run whose orchestrator ended died at once.
 */
function haltState({ dir, key, pidAlive, ...start }) {
  const orchestrated = orchestratorLive(dir, key, pidAlive);
  const quiet = orchestrated !== false && justStarted(start);
  return { died: !quiet, restarting: quiet && orchestrated === true };
}

/** The end gates of a run (`state.endGates`); while they run, with `gate` from the `end` progress file. Else null. */
function endGatesOf(state, dir, key, now, read = readJson) {
  const end = state?.endGates;
  if (!end || typeof end !== 'object') {
    return null;
  }
  if (end.phase !== 'running') {
    return { ...end };
  }
  const gate = gateOf(read(path.join(dir, 'gates', `${key}-end.json`)), { step: 'gates', now });
  return { ...end, ...(gate && { gate }) };
}

/** What the files of run `key` say. */
function readRun(dir, key, { now, pidAlive, closed, locks, graceMs, cache }) {
  const files = ['json', 'log', 'alive'].map((ext) => path.join(dir, `${key}.${ext}`));
  const [stateFile, logFile, aliveFile] = files;
  const state = readJson(stateFile);
  // With a cache, an unchanged log is only stat'ed and its parsed lines are kept.
  const lines = cache ? cache.parsed(logFile, logLines) : logLines(readText(logFile));
  const alive = readJson(aliveFile);
  const live = runnerLive(alive, now, pidAlive);
  const tickets = withLocks(ticketStates(state, { live, closed }), locks);
  const old = isOld(key, tickets, { live, closed });
  // With no log and no heartbeat file there is no sign that a runner ever ran.
  const ran = lines.length > 0 || changedMs(aliveFile) > 0;
  const changed = Math.max(...files.map((f) => changedMs(f)));
  const halted = !live && !old && ran && unfinished(lines);
  return {
    key,
    base: state?.base ?? null,
    providerId: state?.provider ?? null,
    pause: pauseModel(dir, key, now),
    pipeline: runPipeline(state),
    tickets,
    endGates: endGatesOf(state, dir, key, now, locks.read),
    lines,
    agentWaits: locks.agentWaits,
    live,
    old,
    died: false,
    restarting: false,
    ...(halted && haltState({ dir, key, pidAlive, lines, logFile, now, graceMs })),
    closed,
    changedAt: new Date(changed).toISOString(),
  };
}

function summary({ key, base, pause, pipeline, live, old, died, restarting, changedAt, tickets }, provider) {
  const all = Object.values(tickets);
  return {
    key,
    base,
    provider,
    pipeline,
    pause,
    live,
    old,
    died,
    restarting,
    changedAt,
    done: all.filter((T) => T.phase === 'done').length,
    total: all.length,
    costUsd: all.reduce((sum, T) => sum + (T.cost || 0), 0),
  };
}

/** The number of the parent's children in each board column; null with no board. */
function columns(board) {
  if (!board) {
    return null;
  }
  const children = board.children ?? [];
  return Object.fromEntries(STATUSES.map((s) => [s, children.filter((c) => c.status === s).length]));
}

/** The worktree role an agent works in. */
function worktreeModels(worktrees, { agents, tickets, pipeline, stale }) {
  const working = agents.filter((a) => !['free', 'paused'].includes(a.state));
  const busy = new Set(working.map((a) => worktreeOf(a, { tickets, pipeline })));
  const items = stale && new Map(stale.filter((i) => i.path).map((i) => [path.basename(i.path), i]));
  return worktrees.map(({ name, branch, sha, subject, dirtyFiles, added, deleted, wipRef, total }) => {
    const card = { name, branch, sha, subject, dirtyFiles, added, deleted, busy: busy.has(name), wipRef };
    if (total) {
      card.total = total;
    }
    if (!items) {
      return card;
    }
    const item = items.get(name);
    return { ...card, stale: Boolean(item && !item.keep), reason: item?.reason ?? null };
  });
}

function alerts({ key, base, lines, tickets, died, old, closed }) {
  const rerun = rerunCommand(key, base, lines);
  // An old run asks for nothing. A closed ticket may have lines only in the log.
  const asked = old ? [] : ticketAlerts({ key, lines, tickets, rerun });
  const list = asked.filter((a) => !closed.has(a.ticket));
  if (died) {
    const text = 'The runner died: no live heartbeat, and the log has no FINISHED line.';
    const id = alertId(key, { t: lines.at(-1)?.t, kind: 'died', ticket: null });
    list.unshift({ id, kind: 'died', ticket: null, text, command: rerun });
  }
  return list;
}

/** The tickets, slots and pause of a run, and the agents and free slots of a live one. */
function crew(root, run, { now, board, read, cfg }) {
  const dir = path.join(root, '.claude', 'swarm');
  const { key, lines, tickets: states, live } = run;
  const cards = new Map((board?.children ?? []).map((c) => [c.n, c]));
  const tickets = Object.entries(states).map((entry) => ticketModel(lines, entry, cards, { dir, run: key, now, read }));
  const slots = slotsModel(root, dir, run, cfg);
  const pause = pauseModel(dir, key, now);
  const streams = path.join(dir, key);
  const { pipeline } = run;
  const listed = live ? agentList({ dir: streams, tickets, slots: slots.now, board, pause, pipeline }) : [];
  const agents = withAgentWaits(listed, run.agentWaits);
  return { tickets, slots, pause, agents };
}

/** The optimizer runs with no answer yet, of the live runs `runs`. A stopped ticket has none. */
function optimizersOf(dir, runs) {
  return runs
    .filter((r) => r.live)
    .flatMap(({ key, tickets }) =>
      openStarts(readEvents(dir, key))
        .filter((e) => !STOPPED.has(tickets[e.ticket]?.phase))
        .map(({ t, ticket, trigger, reason }) => ({ key, ticket, trigger, reason, since: t })),
    );
}

/** The board of a run's parent among all `boards`; null with none. */
function boardOf(run, boards) {
  const parent = Number(/^parent\/(?<n>\d+)$/u.exec(run.base ?? '')?.groups.n);
  return Object.values(boards ?? {}).find((b) => b?.parent?.n === parent) ?? null;
}

const architectureCache = new Map();

/** The architecture record of `root`, read again only when its file changes. */
function cachedArchitecture(root) {
  let stamp = 'none';
  try {
    const s = statSync(architectureFile(root));
    stamp = `${s.mtimeMs}:${s.size}`;
  } catch {
    // no record
  }
  const hit = architectureCache.get(root);
  if (hit?.stamp === stamp) {
    return hit.map;
  }
  const map = readArchitecture(root);
  architectureCache.set(root, { stamp, map });
  return map;
}

/** How many gates run at once: the live setting, else `swarm.lockSlots.gates` of the board config, else 1. */
function gatesNow(root, read = readJson) {
  const set = testSlots(root, read).gates;
  const board = read(path.join(root, 'docs', 'agents', 'board.json'))?.swarm?.lockSlots?.gates;
  return set ?? (Number.isInteger(board) && board >= 1 && board <= MAX_SLOTS ? board : 1);
}

function runModel(root, run, { now, board, worktrees, stale, read, cfg }) {
  const dir = path.join(root, '.claude', 'swarm');
  const { key, lines, tickets: states, live, died, restarting } = run;
  const { tickets, slots, pause, agents } = crew(root, run, { now, board, read, cfg });
  const map = cachedArchitecture(root);
  const optimizer = optimizerRows(readEvents(dir, key), { key, tickets: states });
  return {
    live,
    died,
    restarting,
    pause,
    slots,
    tests: {
      gates: { now: gatesNow(root, read), pending: null, max: MAX_SLOTS },
      // `now` is null while the default (auto: CPUs - 1) holds.
      files: { now: testSlots(root, read).files ?? null, pending: null, max: availableParallelism() },
      cpus: availableParallelism(),
    },
    startedAt: startedAt(lines),
    tickets: tickets.map((T) => {
      const rows = optimizer.filter((r) => r.ticket === T.n);
      const places = placesOf({ root, ticket: { ...T, base: run.base }, snapshot: map });
      return Object.assign({}, T, { places }, rows.length > 0 && { optimizer: rows });
    }),
    agents,
    failures: failures(lines, states),
    events: events(lines),
    alerts: alerts(run),
    worktrees: worktreeModels(worktrees, { agents, tickets: states, pipeline: run.pipeline, stale }),
    board: columns(board),
    usage: usageModel(readLines(path.join(dir, 'usage.jsonl')), key, now),
  };
}

/** `features`, each ticket in progress of a run with its `places` (SPEC 5.10). */
function withPlaces(root, features, runs) {
  const map = cachedArchitecture(root);
  const placed = (t) => {
    const run = t.phase && runs.find((r) => r.key === t.run);
    const places = run ? placesOf({ root, ticket: { ...t, base: run.base }, snapshot: map }) : [];
    return places.length > 0 ? { ...t, places } : t;
  };
  return features.map((f) => ({ ...f, tickets: f.tickets.map(placed) }));
}

/** The board config of the repo `root`, as written when it does not load. */
const configReaders = new Map();

/** The board config of `root`, kept in `cache` until `board.json` changes. */
function cachedConfig(root, cache) {
  if (!cache) {
    return boardConfig(root);
  }
  if (!configReaders.has(root)) {
    configReaders.set(root, () => boardConfig(root));
  }
  return cache.parsed(configPath(root), configReaders.get(root));
}

function boardConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

/**
 * The repo default Provider (`provider`, `defaultProvider`) and the state of every Provider (`fields`), and the
 * Provider of a run with saved id `id` (`of`): the default one when it has none or an unknown one.
 */
function providerModel(root, cfg) {
  const provider = getProvider(cfg);
  const fields = {
    provider: providerInfo(provider, cfg),
    defaultProvider: provider.id,
    defaultBackup: Boolean(cfg.swarm?.backup),
    backupProvider: backupOf(cfg.swarm?.backup, provider.id),
    providers: providerStatus(root, cfg),
  };
  const of = (id) => providerInfo(getProvider(cfg, listProviders().includes(id) ? id : provider.id), cfg);
  return { fields, of };
}

/**
 * Everything the Web UI page shows: every run, newest change first and the old ones last, the run `key`
 * (default: the first), the live runs (`peers`) and the stale and kept items of `gc` (`stale`). `closed` holds
 * the closed issues and `branches` the merged branches. `boards` holds every parent of the GitHub board, for
 * `features`, `loose` and `shipped`. `warnings` names what is left behind, a low disk and a failed read of the
 * boards (`boardsError`). `run` is null when there is no such run. `hive` holds the agents and free slots of the live
 * runs, `status` the global state. `parents` holds by number each parent with its `catchUp` (see `webui-catchup.mjs`). `health` is the result of the health checks; null before the first read.
 * @param {string} root the repo root
 * @param {Date} now
 * @param {{ key?: string, board?: object | null, worktrees?: Worktree[], peers?: Peer[],
 *   stale?: import('../../runner/worktrees/stale.mjs').StaleItem[], closed?: Set<number>,
 *   branches?: import('./webui-leftovers.mjs').MergedBranch[], pidAlive?: (pid: number) => boolean,
 *   boards?: import('./webui-features.mjs').FeatureBoard[], boardsError?: string | null,
 *   health?: import('../../health/index.mjs').Health | null,
 *   cache?: import('../../runner/run-files/file-cache.mjs').FileCache }} opts the `cache` reads unchanged run logs and ask files
 *   from memory
 */
export function snapshot(root, now, opts = {}) {
  const { key, board = null, worktrees = [], peers = [], stale, closed = new Set(), pidAlive = processAlive } = opts;
  const { branches = [], boards, boardsError, health = null, orchestrators, cache } = opts;
  const dir = path.join(root, '.claude', 'swarm');
  const read = cache ? (file) => cache.json(file) : undefined;
  const waits = lockWaits(root, pidAlive, read);
  const at = Number(now);
  const locks = {
    waits,
    lines: lockLines(root),
    root,
    pidAlive,
    at,
    read,
    agentWaits: agentWaitsOf(root, pidAlive, at, read),
  };
  const cfg = cachedConfig(root, cache);
  const graceMs = (cfg.swarm?.diedGraceSec ?? DIED_GRACE_SEC) * 1000;
  const found = runKeys(dir)
    .map((k) => readRun(dir, k, { now, pidAlive, closed, locks, graceMs, cache }))
    .toSorted((a, b) => Number(a.old) - Number(b.old) || b.changedAt.localeCompare(a.changedAt));
  const selected = key ? found.find((r) => r.key === key) : found[0];
  const liveBases = new Set(found.filter((r) => r.live).map((r) => r.base));
  const unread = boardsError ? [{ id: 'features', text: boardsError, command: null }] : [];
  const decisions = allDecisions(dir, now, closed, cache);
  // Every run log and ask file of this pass has been asked for: the rest are gone, so they leave the cache.
  cache?.sweep();
  const tracked = featuresAndInbox({
    root,
    runs: found,
    boards,
    // An unread stale list (null) holds no cleanup item yet.
    stale: stale ?? [],
    now,
    closed,
    decisions,
    orchestrators,
    pidAlive,
    read,
  });
  const parents = parentsModel({ root, runs: found, features: tracked.features, pidAlive, now: now.getTime(), read });
  // `board` is the one of the selected run; the other live runs have theirs in `boards`.
  const lists = found
    .filter((r) => r.live)
    .map((r) => {
      const own = (r === selected && board) || boardOf(r, boards);
      const { agents } = crew(root, r, { now, board: own, read, cfg });
      return { key: r.key, agents: [...catchUpAgents(r.key, parents), ...agents] };
    });
  const providers = providerModel(root, cfg);
  const cells = orchestratorsModel({ root, features: tracked.features, decisions, pidAlive, cfg });
  return {
    ...barsModel({
      dir,
      runs: found,
      lists,
      closed,
      now,
      decisions,
      read,
      orchestrators: cells,
      optimizers: optimizersOf(dir, found),
    }),
    ...tracked,
    decisions,
    features: withPlaces(root, tracked.features, found),
    parents,
    ...providers.fields,
    warnings: [
      ...leftoverWarnings({ stale: stale ?? [], branches, closed, liveBases }),
      // The page has its own rows for leftovers, from git data that also holds the branches on GitHub.
      ...(health?.warnings ?? []).filter((w) => w.id !== 'leftovers'),
      ...unread,
    ],
    roster: rosterModel(root, found, now, { read, cfg }),
    planUsage: planUsageModel(readLines(path.join(dir, 'usage.jsonl')), health?.checks ?? [], {
      now,
      autoPause: cfg.swarm?.autoPause ?? false,
    }),
    runs: found.map((r) => summary(r, providers.of(r.providerId))),
    run: selected
      ? {
          ...runModel(root, selected, { now, board, worktrees, stale, read, cfg }),
          provider: providers.of(selected.providerId),
        }
      : null,
    peers: liveRuns(peers),
    stale: stale ?? [],
    health,
  };
}
