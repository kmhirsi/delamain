import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../../update-gh-board/board.mjs';
import {
  changedMs,
  listFiles,
  readJson,
  readText,
  runName,
  slotCount,
  webuiPipeline,
} from '../../runner/interface-files.mjs';
import { overlap } from '../../runner/interface-decisions.mjs';
import { readStream, streamEvents } from '../../agent-streams/stream/stream.mjs';
import { checkStages, stageIndex, stageKindOf, stagesOf, workersOf } from '../agents/webui-stages.mjs';

export { pauseModel } from '../../runner/interface-decisions.mjs';

const DEFAULT_SLOTS_MAX = 8;

export const slotsMax = (cfg) => cfg?.swarm?.slotsMax ?? DEFAULT_SLOTS_MAX;

function maxSlots(root) {
  try {
    return slotsMax(loadConfig(root));
  } catch {
    return slotsMax(null);
  }
}

export function slotsModel(root, dir, { key, lines }, cfg = undefined) {
  const asked = readJson(path.join(dir, `${key}.slots.json`))?.slots;
  const pending = Number.isInteger(asked) && asked > 0 ? asked : null;
  return { now: slotCount(lines), pending, max: cfg === undefined ? maxSlots(root) : slotsMax(cfg) };
}

const STEP_ROLE = { code: 'coder', test: 'tester' };

function stepAgents(ticket, pipeline) {
  const { step } = ticket;
  if (step === 'merger') {
    return [{ role: 'merger' }];
  }
  if (step === 'review') {
    const stages = checkStages(pipeline);
    return stages[stageIndex(stages, 'review', ticket.history?.at(-1))]?.agents ?? [];
  }
  if (!step || stageKindOf(step)) {
    return [];
  }
  const roles = new Set(step.split('+').map((name) => STEP_ROLE[name] ?? name));
  const work = stagesOf(pipeline).find((s) => s.kind === 'work');
  return (work?.agents ?? []).filter((a) => roles.has(a.role));
}

export function worktreeOf(a, { tickets, pipeline }) {
  const T = tickets[a.ticket];
  const workers = workersOf(T, T?.pipeline ? webuiPipeline(T.pipeline) : pipeline);
  const integration = workers.length === 1 ? workers[0] : 'merge';
  return `t${a.ticket}-${workers.includes(a.role) ? a.role : integration}`;
}

function waitsOnLock(text) {
  let pending = null;
  for (const event of streamEvents(text)) {
    const content = Array.isArray(event.message?.content) ? event.message.content : [];
    for (const block of content) {
      if (block.type === 'tool_use') {
        pending = block;
      } else if (block.type === 'tool_result' && block.tool_use_id === pending?.id) {
        pending = null;
      }
    }
  }
  return /swarm\.mjs["']? lock /u.test(String(pending?.input?.command ?? ''));
}

function agentState(text, lastTool) {
  if (!lastTool) {
    return 'idle';
  }
  return waitsOnLock(text) ? 'lock' : 'working';
}

function openStream(dir, n, { role, agent: definition = `swarm-${role}` }) {
  const base = definition.replace(/^swarm-/u, '');
  const stem = definition === `swarm-${role}` ? base : `${base}-${role}`;
  const escaped = stem.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  const name = new RegExp(`^${n}-${escaped}(-\\d+)?\\.jsonl$`, 'u');
  const files = listFiles(dir)
    .filter((f) => name.test(f))
    .map((f) => path.join(dir, f))
    .toSorted((a, b) => changedMs(b) - changedMs(a));
  const open = files.find((f) => existsSync(`${f}.open`) || !readStream(readText(f)).result);
  if (open) {
    return readText(open);
  }
  return files.length > 0 ? null : '';
}

function agent({ dir, ticket }, worker) {
  const { role } = worker;
  const text = openStream(dir, ticket.n, worker);
  if (text === null) {
    return [];
  }
  const { lastTool } = readStream(text);
  return [
    {
      ticket: ticket.n,
      role,
      model: ticket.tier?.model ?? null,
      effort: ticket.tier?.effort ?? null,
      round: ticket.round,
      since: ticket.stepAt,
      state: agentState(text, lastTool),
      lastTool,
      queued: text === '',
    },
  ];
}

export function catchUpMerger({ root, run, n, state }) {
  const dir = path.join(root, '.claude', 'swarm', run.key);
  const ticket = { n, tier: state?.tier, round: state?.tickets?.[n]?.rounds ?? 0, stepAt: state?.stepAt ?? null };
  const stream = openStream(dir, n, { role: 'merger' });
  return run.live && stream ? agent({ dir, ticket }, { role: 'merger' })[0] : null;
}

function waiting(tickets, board) {
  const resume = tickets.filter((T) => T.phase === 'resume').map((T) => T.n);
  const busy = new Set(tickets.filter((T) => !['new', 'resume'].includes(T.phase)).map((T) => T.n));
  const ready = (board?.children ?? []).filter((c) => c.status === 'Ready' && !busy.has(c.n)).map((c) => c.n);
  return [...new Set([...resume, ...ready])];
}

function ticketAgents({ dir, ticket, pause, pipeline }) {
  const own = stepAgents(ticket, ticket.pipeline ?? pipeline);
  const cards = own.flatMap((worker) => agent({ dir, ticket }, worker));
  if (!pause) {
    return cards;
  }
  if (cards.length === 0) {
    const { n, step, round, stepAt } = ticket;
    return [{ ticket: n, role: null, step, round, since: stepAt, state: 'paused', lastTool: null }];
  }
  return pause.mode === 'hard' ? cards.map((c) => ({ ...c, state: 'paused' })) : cards;
}

const OPEN = /^(?<n>\d+)-(?<role>[a-z][a-z-]*?)(?:-\d+)?\.jsonl\.open$/u;

export function stoppingOf(dir, { key, live }, { holds = [], orchestrator = null } = {}) {
  const agents = live
    ? listFiles(path.join(dir, key)).flatMap((file) => {
        const found = OPEN.exec(file)?.groups;
        return found ? [{ ticket: Number(found.n), role: found.role }] : [];
      })
    : [];
  const tests = holds.filter((held) => held.run && held.run === runName(key)).map((held) => held.ticket);
  return { agents, tests, orchestrator: Boolean(orchestrator?.ending) };
}

export function agentList({ dir, tickets, slots, board, pause = null, pipeline = null }) {
  const running = tickets.filter((T) => T.phase === 'running');
  const agents = running.flatMap((ticket) => ticketAgents({ dir, ticket, pause, pipeline }));
  const next = pause ? [] : waiting(tickets, board);
  const free = Array.from({ length: Math.max(0, slots - agents.filter((a) => !a.queued).length) }, (_, i) => ({
    state: 'free',
    next: next[i] ?? null,
  }));
  return [...agents, ...free];
}

export function liveRuns(peers) {
  return peers.map(({ key, pid, running, files }) => ({
    key,
    pid,
    running,
    overlaps: peers
      .filter((p) => p.key !== key)
      .map((p) => ({ key: p.key, files: overlap(files, p.files) }))
      .filter((o) => o.files.length > 0),
  }));
}
