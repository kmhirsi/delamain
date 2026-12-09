// The hive bar and the status bar of Web UI v2: the agents and free slots of every live run, and the global state.
import path from 'node:path';
import { allDecisions } from '../runner/decisions.mjs';
import { changedMs, readLines } from '../runner/files.mjs';
import { events, ticketAlerts } from '../runner/runlog.mjs';
import { spendModel } from './webui-usage.mjs';
import { STOPPED } from '../runner/ladder.mjs';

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
 * The `hive` and `status` parts of the view model. `runs` come with the newest change first and the old ones
 * last; `lists` holds the agents and free slots of each live one; `dir` is the swarm folder.
 * `orchestrators` are those of the delegated features, `optimizers` the optimizer runs with no answer yet: neither
 * takes a slot.
 * @param {{ dir: string, runs: object[], lists: Parameters<typeof hiveModel>[0], closed: Set<number>,
 *   now: Date, orchestrators?: import('./webui-orch-model.mjs').Orchestrator[],
 *   optimizers?: { key: string, ticket: number, trigger: string, reason: string, since: string }[] }} input
 */
export function barsModel({ dir, runs, lists, closed, now, orchestrators = [], optimizers = [] }) {
  const hive = {
    ...hiveModel(lists),
    ...(orchestrators.length > 0 && { orchestrators }),
    ...(optimizers.length > 0 && { optimizers }),
  };
  // The run with the newest log line: a heartbeat or a state write is no event.
  const logged = (r) => changedMs(path.join(dir, `${r.key}.log`));
  const [latest] = runs.filter((r) => r.lines.length > 0).toSorted((a, b) => logged(b) - logged(a));
  const status = {
    lead: lead(runs, allDecisions(dir, now, closed).length),
    live: runs.filter((r) => r.live).length,
    agents: hive.agents.length,
    free: hive.free.length,
    ...spendModel(readLines(path.join(dir, 'usage.jsonl')), now),
    lastEvent: latest ? events(latest.lines).at(-1) : null,
  };
  return { hive, status };
}
