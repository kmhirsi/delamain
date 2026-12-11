// The hive bar and the status bar of Web UI v2: the agents and free slots of every live run, and the global state.
import path from 'node:path';
import { changedMs, listFiles, readJson, readLines } from '../../runner/index.mjs';
import { events, ticketAlerts } from '../../runner/run-files/runlog.mjs';
import { spendModel } from './webui-usage.mjs';
import { STOPPED } from '../../runner/ladder/ladder.mjs';
import { gateOf } from './webui-gate-progress.mjs';

/**
 * One entry per agent at work and one per free slot, from the agent lists of the live runs.
 * @param {{ key: string, agents: { state: string, ticket?: number, role?: string | null, model?: string | null,
 *   effort?: string | null, lastTool?: { name: string, target: string } | null, next?: number | null }[] }[]} lists
 */
function hiveModel(lists) {
  const all = lists.flatMap(({ key, agents }) => agents.map((a) => ({ key, a })));
  return {
    // A paused ticket with no running agent has no role: it is no agent.
    agents: all
      .filter(({ a }) => a.state !== 'free' && a.role && !a.queued)
      .map(({ key, a: { ticket, role, model, effort, lastTool, lockWait } }) => ({
        key,
        ticket,
        role,
        model,
        effort,
        tool: lastTool,
        lockWait: lockWait ?? null,
      })),
    free: all.filter(({ a }) => a.state === 'free').map(({ key, a }) => ({ key, next: a.next })),
  };
}

/** The label of a gate progress file that is no ticket's: the catch-up and the end gates of a parent. */
const LABELS = new Set(['catchup', 'end']);

/** The parent of run `key` (`p311`, `p311-catchup`); null for another run. */
const parentOf = (key) => {
  const n = /^p(?<n>\d+)(?:-|$)/u.exec(key)?.groups.n;
  return n ? Number(n) : null;
};

/**
 * One entry per gate the runner of a live run has in progress, from its progress files `gates/<key>-<label>.json`:
 * `{ key, parent, ticket, label, gate }`. `label` is `gates` for a ticket, else `catchup` or `end`, whose ticket
 * is the parent. A gate that ended over 15 s ago is gone (`gateOf`).
 */
function runnersOf(dir, runs, now, read = readJson) {
  const files = listFiles(path.join(dir, 'gates'));
  return runs
    .filter((r) => r.live)
    .flatMap((r) => {
      const parent = parentOf(r.key);
      return files.flatMap((file) => {
        const label = file.startsWith(`${r.key}-`) ? file.slice(r.key.length + 1).replace(/\.json$/u, '') : '';
        const ticket = /^\d+$/u.test(label) ? Number(label) : null;
        // A ticket file counts while its step is `gates`, or until 15 s after it ended.
        const own = ticket ? r.tickets?.[ticket] : null;
        if (!(ticket || (LABELS.has(label) && parent))) {
          return [];
        }
        const progress = read(path.join(dir, 'gates', file));
        const step = ticket && own?.step !== 'gates' && !progress?.end ? own?.step : 'gates';
        const gate = gateOf(progress, { step, now: Number(now) });
        return gate ? [{ key: r.key, parent, ticket: ticket ?? parent, label: ticket ? 'gates' : label, gate }] : [];
      });
    });
}

/**
 * One entry per live lock wait of a ticket of a live run: `{ ticket, by, role, name, ahead, since }`. `by` is
 * `agent` when an agent of the ticket waits (`agents` of the hive), else `runner`.
 */
function waitsOf(runs, agents) {
  const found = new Map();
  for (const a of agents) {
    if (a.lockWait && a.ticket && !found.has(a.ticket)) {
      const { name = null, ahead = null, since = null } = a.lockWait;
      found.set(a.ticket, { ticket: a.ticket, by: 'agent', role: a.role ?? null, name, ahead, since });
    }
  }
  for (const r of runs.filter((run) => run.live)) {
    for (const [n, T] of Object.entries(r.tickets ?? {})) {
      const ticket = Number(n);
      if (T?.lockWait && !found.has(ticket)) {
        const { name = null, ahead = null, since = null } = T.lockWait;
        found.set(ticket, { ticket, by: 'runner', role: null, name, ahead, since });
      }
    }
  }
  return [...found.values()];
}

/** A ticket that ended with no PASS. A `permission` stop only waits for an answer. */
const failed = (T) => T.phase !== 'permission' && STOPPED.has(T.phase);

/** True when a ticket of the run asks for something. */
const asks = ({ key, lines, tickets, closed }) =>
  ticketAlerts({ key, lines, tickets, rerun: null }).some((a) => !closed.has(a.ticket));

/** The worst state of all runs: red, then amber, then blue, then grey. An old run asks for nothing. */
function lead(runs, decisions) {
  const current = runs.filter((r) => !r.old);
  if (current.some((r) => r.died || Object.values(r.tickets).some((T) => failed(T)))) {
    return 'red';
  }
  if (decisions > 0 || current.some((r) => asks(r))) {
    return 'amber';
  }
  return runs.some((r) => r.live) ? 'blue' : 'grey';
}

/**
 * The `hive` and `status` parts of the view model. The hive holds the `runners`, the gates in progress, and the
 * `waits`, the lock waits, each only when it has one: neither takes a slot. `runs` come with the newest change first and the old ones
 * last; `lists` holds the agents and free slots of each live one; `dir` is the swarm folder.
 * `orchestrators` are those of the delegated features, `optimizers` the optimizer runs with no answer yet: neither
 * takes a slot.
 * @param {{ dir: string, runs: object[], lists: Parameters<typeof hiveModel>[0], closed?: Set<number>,
 *   now: Date, decisions?: import('../../runner/pause/decisions.mjs').Decision[], orchestrators?: import('../orchestrators/webui-orch-model.mjs').Orchestrator[],
 *   optimizers?: { key: string, ticket: number, trigger: string, reason: string, since: string }[] }} input
 */
export function barsModel({ dir, runs, lists, now, decisions = [], orchestrators = [], optimizers = [], read }) {
  const agents = hiveModel(lists);
  const runners = runnersOf(dir, runs, now, read);
  const waits = waitsOf(runs, agents.agents);
  const hive = {
    ...agents,
    ...(runners.length > 0 && { runners }),
    ...(waits.length > 0 && { waits }),
    ...(orchestrators.length > 0 && { orchestrators }),
    ...(optimizers.length > 0 && { optimizers }),
  };
  // The run with the newest log line: a heartbeat or a state write is no event.
  const logged = (r) => changedMs(path.join(dir, `${r.key}.log`));
  const [latest] = runs.filter((r) => r.lines.length > 0).toSorted((a, b) => logged(b) - logged(a));
  const status = {
    lead: lead(runs, decisions.length),
    live: runs.filter((r) => r.live).length,
    agents: hive.agents.length,
    free: hive.free.length,
    ...spendModel(readLines(path.join(dir, 'usage.jsonl')), now),
    lastEvent: latest ? events(latest.lines).at(-1) : null,
  };
  return { hive, status };
}
