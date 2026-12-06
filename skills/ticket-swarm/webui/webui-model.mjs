// The view model of the swarm Web UI, built from the files in `.claude/swarm/`. Git and board data come in as
// arguments.
import path from 'node:path';
import { configPath, loadConfig, STATUSES } from '../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../providers/index.mjs';
import { agentList, liveRuns, pauseModel, slotsModel, worktreeOf } from './webui-agents.mjs';
import { changedMs, processAlive, readJson, readLines, readText, runKeys, runnerLive } from '../runner/files.mjs';
import { barsModel } from './webui-hive.mjs';
import { orchestratorsModel } from './webui-orch-model.mjs';
import { allDecisions } from '../runner/decisions.mjs';
import { openStarts, optimizerRows, readEvents } from '../runner/optimizer-events.mjs';
import { STOPPED } from '../runner/ladder.mjs';
import { lockLines, lockWaits, waitTotals } from '../runner/lockrecord.mjs';
import {
  alertId,
  events,
  failures,
  logLines,
  rerunCommand,
  startedAt,
  ticketAlerts,
  unfinished,
} from '../runner/runlog.mjs';
import { featuresAndInbox } from './webui-inbox.mjs';
import { leftoverWarnings } from './webui-leftovers.mjs';
import { providerInfo, providerStatus } from './webui-providers.mjs';
import { rosterModel, usageModel } from './webui-usage.mjs';
import { runPipeline, ticketModel, ticketStates } from './webui-ticket.mjs';

/** @typedef {import('../runner/peers.mjs').Peer} Peer */

/** @typedef {import('../runner/gitparse.mjs').Worktree} Worktree */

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

/** `tickets`, each with the lock wait it is in and the total it waited, from the records of `locks`. */
function withLocks(tickets, { waits, lines }) {
  return Object.fromEntries(
    Object.entries(tickets).map(([n, T]) => {
      const lockWait = waits.get(Number(n));
      const waited = waitTotals(lines, Number(n));
      return [n, { ...T, ...(lockWait && { lockWait }), ...(waited && { waited }) }];
    }),
  );
}

/** What the files of run `key` say. */
function readRun(dir, key, { now, pidAlive, closed, locks }) {
  const files = ['json', 'log', 'alive'].map((ext) => path.join(dir, `${key}.${ext}`));
  const [stateFile, logFile, aliveFile] = files;
  const state = readJson(stateFile);
  const lines = logLines(readText(logFile));
  const alive = readJson(aliveFile);
  const live = runnerLive(alive, now, pidAlive);
  const tickets = withLocks(ticketStates(state, { live, closed }), locks);
  const old = isOld(key, tickets, { live, closed });
  // With no log and no heartbeat file there is no sign that a runner ever ran.
  const ran = lines.length > 0 || changedMs(aliveFile) > 0;
  const changed = Math.max(...files.map((f) => changedMs(f)));
  return {
    key,
    base: state?.base ?? null,
    providerId: state?.provider ?? null,
    pause: pauseModel(dir, key, now),
    pipeline: runPipeline(state),
    tickets,
    lines,
    live,
    old,
    died: !live && !old && ran && unfinished(lines),
    closed,
    changedAt: new Date(changed).toISOString(),
  };
}

function summary({ key, base, pause, pipeline, live, old, died, changedAt, tickets }, provider) {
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
function crew(root, run, { now, board }) {
  const dir = path.join(root, '.claude', 'swarm');
  const { key, lines, tickets: states, live } = run;
  const cards = new Map((board?.children ?? []).map((c) => [c.n, c]));
  const tickets = Object.entries(states).map((entry) => ticketModel(lines, entry, cards));
  const slots = slotsModel(root, dir, run);
  const pause = pauseModel(dir, key, now);
  const streams = path.join(dir, key);
  const { pipeline } = run;
  const agents = live ? agentList({ dir: streams, tickets, slots: slots.now, board, pause, pipeline }) : [];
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

function runModel(root, run, { now, board, worktrees, stale }) {
  const dir = path.join(root, '.claude', 'swarm');
  const { key, lines, tickets: states, live, died } = run;
  const { tickets, slots, pause, agents } = crew(root, run, { now, board });
  const optimizer = optimizerRows(readEvents(dir, key), { key, tickets: states });
  return {
    live,
    died,
    pause,
    slots,
    startedAt: startedAt(lines),
    tickets: tickets.map((T) => {
      const rows = optimizer.filter((r) => r.ticket === T.n);
      return rows.length > 0 ? Object.assign({}, T, { optimizer: rows }) : T;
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

/**
 * The repo default Provider (`provider`, `defaultProvider`) and the state of every Provider (`fields`), and the
 * Provider of a run with saved id `id` (`of`): the default one when it has none or an unknown one.
 */
function providerModel(root) {
  let cfg;
  try {
    cfg = loadConfig(root);
  } catch {
    cfg = readJson(configPath(root)) ?? {};
  }
  const provider = getProvider(cfg);
  const fields = {
    provider: providerInfo(provider, cfg),
    defaultProvider: provider.id,
    defaultBackup: Boolean(cfg.swarm?.backup),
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
 * runs, `status` the global state. `health` is the result of the health checks; null before the first read.
 * @param {string} root the repo root
 * @param {Date} now
 * @param {{ key?: string, board?: object | null, worktrees?: Worktree[], peers?: Peer[],
 *   stale?: import('../runner/stale.mjs').StaleItem[], closed?: Set<number>,
 *   branches?: import('./webui-leftovers.mjs').MergedBranch[], pidAlive?: (pid: number) => boolean,
 *   boards?: import('./webui-features.mjs').FeatureBoard[], boardsError?: string | null,
 *   health?: import('../health/index.mjs').Health | null }} opts
 */
export function snapshot(root, now, opts = {}) {
  const { key, board = null, worktrees = [], peers = [], stale, closed = new Set(), pidAlive = processAlive } = opts;
  const { branches = [], boards, boardsError, health = null, orchestrators } = opts;
  const dir = path.join(root, '.claude', 'swarm');
  const locks = { waits: lockWaits(root, pidAlive), lines: lockLines(root) };
  const found = runKeys(dir)
    .map((k) => readRun(dir, k, { now, pidAlive, closed, locks }))
    .toSorted((a, b) => Number(a.old) - Number(b.old) || b.changedAt.localeCompare(a.changedAt));
  const selected = key ? found.find((r) => r.key === key) : found[0];
  const liveBases = new Set(found.filter((r) => r.live).map((r) => r.base));
  const unread = boardsError ? [{ id: 'features', text: boardsError, command: null }] : [];
  // `board` is the one of the selected run; the other live runs have theirs in `boards`.
  const lists = found
    .filter((r) => r.live)
    .map((r) => {
      const own = (r === selected && board) || boardOf(r, boards);
      return { key: r.key, agents: crew(root, r, { now, board: own }).agents };
    });
  const providers = providerModel(root);
  const tracked = featuresAndInbox({ root, runs: found, boards, stale, now, closed, orchestrators, pidAlive });
  const decisions = allDecisions(dir, now, closed);
  const cells = orchestratorsModel({ root, features: tracked.features, decisions, pidAlive });
  return {
    ...barsModel({ dir, runs: found, lists, closed, now, orchestrators: cells, optimizers: optimizersOf(dir, found) }),
    ...tracked,
    ...providers.fields,
    warnings: [
      ...leftoverWarnings({ stale: stale ?? [], branches, closed, liveBases }),
      // The page has its own rows for leftovers, from git data that also holds the branches on GitHub.
      ...(health?.warnings ?? []).filter((w) => w.id !== 'leftovers'),
      ...unread,
    ],
    roster: rosterModel(root, found, now),
    runs: found.map((r) => summary(r, providers.of(r.providerId))),
    run: selected
      ? { ...runModel(root, selected, { now, board, worktrees, stale }), provider: providers.of(selected.providerId) }
      : null,
    peers: liveRuns(peers),
    stale: stale ?? [],
    health,
  };
}
