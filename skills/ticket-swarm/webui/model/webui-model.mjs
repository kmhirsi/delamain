import { availableParallelism } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig, STATUSES } from '../../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { agentList, liveRuns, pauseModel, slotsMax, slotsModel, stoppingOf, worktreeOf } from './webui-agents.mjs';
import {
  changedMs,
  processAlive,
  readJson,
  readLines,
  readText,
  runKeys,
  runnerLive,
  openStarts,
  optimizerRows,
  readEvents,
  MAX_AGENTS,
  MAX_SLOTS,
  agentsAtOnce,
  runName,
  agentLockWaits,
  lockHolds,
  lockLines,
  lockWaits,
  maxTestFiles,
  testSlots,
  waitTotals,
  waitsAhead,
  alertId,
  events,
  failures,
  logLines,
  rerunCommand,
  slotCount,
  startedAt,
  ticketAlerts,
  unfinishedLog as unfinished,
  backupOf,
} from '../../runner/interface-files.mjs';
import { catchUpAgents, parentsModel } from './webui-catchup.mjs';
import { barsModel } from './webui-hive.mjs';
import { orchestratorsModel } from '../orchestrators/webui-orch-model.mjs';
import { allDecisions, stampTime } from '../../runner/interface-decisions.mjs';
import { STOPPED } from '../../runner/interface-ladder.mjs';
import { statSync } from 'node:fs';
import { architectureFile, readArchitecture } from '../../health/architecture-record.mjs';
import { placesOf } from '../codebase/webui-places.mjs';
import { featuresAndInbox } from '../inbox/webui-inbox.mjs';
import { leftoverWarnings } from './webui-leftovers.mjs';
import { providerInfo, providerStatus } from './webui-providers.mjs';
import { planUsageModel, rosterModel, usageModel } from './webui-usage.mjs';
import { gateOf } from './webui-gate-progress.mjs';
import { runPipeline, ticketModel, ticketStates } from './webui-ticket.mjs';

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

const agentWaitsOf = (root, pidAlive, at, read) =>
  agentLockWaits(root, pidAlive, read).map((wait) => {
    const { ahead, waitedMs } = inLine(root, wait, pidAlive, at, read);
    const lockWait = { name: wait.name, since: wait.since, ahead, ...(waitedMs !== undefined && { waitedMs }) };
    return { ticket: wait.ticket ?? null, role: wait.role ?? null, lockWait };
  });

function withAgentWaits(agents, waits = []) {
  return agents.map((a) => {
    const wait = waits.find((w) => a.ticket && w.ticket === a.ticket && (!w.role || w.role === a.role));
    if (!wait || a.state === 'free') {
      return a;
    }
    return { ...a, lockWait: wait.lockWait, ...(a.state !== 'paused' && { state: 'lock' }) };
  });
}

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

const DIED_GRACE_SEC = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

function orchestratorLive(dir, key, pidAlive) {
  const parent = /^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n;
  const record = parent ? readJson(path.join(dir, 'orch', `p${parent}.json`)) : null;
  return record ? Boolean(record.pid) && pidAlive(record.pid) : null;
}

function justStarted({ lines, logFile, now, graceMs }) {
  const stamp = startedAt(lines);
  return Boolean(stamp) && now - changedMs(logFile) < DAY_MS && now - Date.parse(stampTime(stamp, now)) <= graceMs;
}

function haltState({ dir, key, pidAlive, ...start }) {
  const orchestrated = orchestratorLive(dir, key, pidAlive);
  const quiet = orchestrated !== false && justStarted(start);
  return { died: !quiet, restarting: quiet && orchestrated === true };
}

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

function readRun(dir, key, { now, pidAlive, closed, locks, graceMs, cache }) {
  const files = ['json', 'log', 'alive'].map((ext) => path.join(dir, `${key}.${ext}`));
  const [stateFile, logFile, aliveFile] = files;
  const state = readJson(stateFile);
  const lines = cache ? cache.parsed(logFile, logLines) : logLines(readText(logFile));
  const alive = readJson(aliveFile);
  const live = runnerLive(alive, now, pidAlive);
  const tickets = withLocks(ticketStates(state, { live, closed }), locks);
  const old = isOld(key, tickets, { live, closed });
  const ran = startedAt(lines) !== null || changedMs(aliveFile) > 0;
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

function withStopping(dir, run, holds, cells) {
  if (!run.pause) {
    return run;
  }
  const orchestrator = cells.find((c) => runName(run.key) === `p${c.parent}`);
  return { ...run, pause: { ...run.pause, stopping: stoppingOf(dir, run, { holds, orchestrator }) } };
}

function columns(board) {
  if (!board) {
    return null;
  }
  const children = board.children ?? [];
  return Object.fromEntries(STATUSES.map((s) => [s, children.filter((c) => c.status === s).length]));
}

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
  const asked = old ? [] : ticketAlerts({ key, lines, tickets, rerun });
  const list = asked.filter((a) => !closed.has(a.ticket));
  if (died) {
    const text = 'The runner crashed: no live heartbeat, and the log has no FINISHED line.';
    const id = alertId(key, { t: lines.at(-1)?.t, kind: 'died', ticket: null });
    list.unshift({ id, kind: 'died', ticket: null, text, command: rerun });
  }
  return list;
}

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

function optimizersOf(dir, runs) {
  return runs
    .filter((r) => r.live)
    .flatMap(({ key, tickets }) =>
      openStarts(readEvents(dir, key))
        .filter((e) => !STOPPED.has(tickets[e.ticket]?.phase))
        .map(({ t, ticket, trigger, reason }) => ({ key, ticket, trigger, reason, since: t })),
    );
}

function boardOf(run, boards) {
  const parent = Number(/^parent\/(?<n>\d+)$/u.exec(run.base ?? '')?.groups.n);
  return Object.values(boards ?? {}).find((b) => b?.parent?.n === parent) ?? null;
}

const architectureCache = new Map();

function cachedArchitecture(root) {
  let stamp = 'none';
  try {
    const s = statSync(architectureFile(root));
    stamp = `${s.mtimeMs}:${s.size}`;
  } catch {}
  const hit = architectureCache.get(root);
  if (hit?.stamp === stamp) {
    return hit.map;
  }
  const map = readArchitecture(root);
  architectureCache.set(root, { stamp, map });
  return map;
}

function gatesNow(root, read = readJson) {
  const set = testSlots(root, read).gates;
  const board = read(path.join(root, 'docs', 'agents', 'board.json'))?.swarm?.lockSlots?.gates;
  return set ?? (Number.isInteger(board) && board >= 1 && board <= MAX_SLOTS ? board : 1);
}

const testsNow = (root, read) => ({
  gates: { now: gatesNow(root, read), pending: null, max: MAX_SLOTS },
  files: { now: testSlots(root, read).files ?? null, pending: null, max: maxTestFiles() },
  cpus: availableParallelism(),
});

const atWork = (agents) => agents.filter((a) => !a.queued && !['free', 'paused'].includes(a.state)).length;

function limitsNow(root, { cfg, read, lists, holds }) {
  const tests = testsNow(root, read);
  return {
    agents: {
      now: agentsAtOnce(root, read),
      max: MAX_AGENTS,
      busy: lists.reduce((sum, { agents }) => sum + atWork(agents), 0),
    },
    slots: { now: cfg?.swarm?.slots ?? slotCount([]), max: slotsMax(cfg) },
    tests: { ...tests, gates: { ...tests.gates, busy: holds.length } },
  };
}

function withLimits(root, features, { runs, cfg, read, lists, holds }) {
  const own = testSlots(root, read).runs ?? {};
  const dir = path.join(root, '.claude', 'swarm');
  return features.map(({ slots, ...feature }) => {
    const key = `p${feature.n}`;
    const run = runs.find((r) => r.key === key);
    const { now, pending, max } = slotsModel(root, dir, { key, lines: run?.lines ?? [] }, cfg);
    const start = slots ?? cfg?.swarm?.slots ?? slotCount([]);
    const mine = lists.filter((l) => runName(l.key) === key).flatMap(({ agents }) => agents);
    const limits = {
      agents: { now: run?.live ? now : start, pending, max, busy: atWork(mine) },
      tests: { now: own[key] ?? null, max: MAX_SLOTS, busy: holds.filter((r) => r.run === key).length },
    };
    return { ...feature, limits };
  });
}

function runModel(root, run, { now, board, worktrees, stale, read, cfg, filesIn }) {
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
    tests: testsNow(root, read),
    startedAt: startedAt(lines),
    tickets: tickets.map((T) => {
      const rows = optimizer.filter((r) => r.ticket === T.n);
      const places = placesOf({ root, ticket: { ...T, base: run.base }, snapshot: map, filesIn });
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

function withPlaces(root, features, runs, filesIn) {
  const map = cachedArchitecture(root);
  const placed = (t) => {
    const run = t.phase && runs.find((r) => r.key === t.run);
    const places = run ? placesOf({ root, ticket: { ...t, base: run.base }, snapshot: map, filesIn }) : [];
    return places.length > 0 ? { ...t, places } : t;
  };
  return features.map((f) => ({ ...f, tickets: f.tickets.map(placed) }));
}

const configReaders = new Map();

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

export function snapshot(root, now, opts = {}) {
  const { key, board = null, worktrees = [], peers = [], stale, closed = new Set(), pidAlive = processAlive } = opts;
  const { branches = [], boards, boardsError, health = null, orchestrators, cache, filesIn } = opts;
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
  cache?.sweep();
  const tracked = featuresAndInbox({
    root,
    runs: found,
    boards,
    stale: stale ?? [],
    now,
    closed,
    decisions,
    orchestrators,
    pidAlive,
    read,
    cfg,
  });
  const parents = parentsModel({ root, runs: found, features: tracked.features, pidAlive, now: now.getTime(), read });
  const lists = found
    .filter((r) => r.live)
    .map((r) => {
      const own = (r === selected && board) || boardOf(r, boards);
      const { agents } = crew(root, r, { now, board: own, read, cfg });
      return { key: r.key, agents: [...catchUpAgents(r.key, parents), ...agents] };
    });
  const limited = { runs: found, cfg, read, lists, holds: lockHolds(root, 'gates', pidAlive, read) };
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
    features: withLimits(root, withPlaces(root, tracked.features, found, filesIn), limited),
    parents,
    ...providers.fields,
    warnings: [
      ...leftoverWarnings({ stale: stale ?? [], branches, closed, liveBases }),
      ...(health?.warnings ?? []).filter((w) => w.id !== 'tidy'),
      ...unread,
    ],
    roster: rosterModel(root, found, now, { read, cfg }),
    planUsage: planUsageModel(readLines(path.join(dir, 'usage.jsonl')), health?.usage ?? [], {
      now,
      cfg,
    }),
    limits: limitsNow(root, limited),
    runs: found.map((r) => summary(withStopping(dir, r, limited.holds, cells), providers.of(r.providerId))),
    run: selected
      ? {
          ...runModel(root, selected, { now, board, worktrees, stale, read, cfg, filesIn }),
          provider: providers.of(selected.providerId),
        }
      : null,
    peers: liveRuns(peers),
    stale: stale ?? [],
    health,
  };
}
