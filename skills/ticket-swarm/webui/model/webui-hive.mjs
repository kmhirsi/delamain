import path from 'node:path';
import { changedMs, listFiles, readJson, readLines, events, ticketAlerts } from '../../runner/interface-files.mjs';
import { spendModel } from './webui-usage.mjs';
import { STOPPED } from '../../runner/interface-ladder.mjs';
import { gateOf } from './webui-gate-progress.mjs';

function hiveModel(lists) {
  const all = lists.flatMap(({ key, agents }) => agents.map((a) => ({ key, a })));
  return {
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

const LABELS = new Set(['catchup', 'end']);

const parentOf = (key) => {
  const n = /^p(?<n>\d+)(?:-|$)/u.exec(key)?.groups.n;
  return n ? Number(n) : null;
};

function runnersOf(dir, runs, now, read = readJson) {
  const files = listFiles(path.join(dir, 'gates'));
  return runs
    .filter((r) => r.live)
    .flatMap((r) => {
      const parent = parentOf(r.key);
      return files.flatMap((file) => {
        const label = file.startsWith(`${r.key}-`) ? file.slice(r.key.length + 1).replace(/\.json$/u, '') : '';
        const ticket = /^\d+$/u.test(label) ? Number(label) : null;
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

const failed = (T) => T.phase !== 'permission' && STOPPED.has(T.phase);

const asks = ({ key, lines, tickets, closed }) =>
  ticketAlerts({ key, lines, tickets, rerun: null }).some((a) => !closed.has(a.ticket));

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
