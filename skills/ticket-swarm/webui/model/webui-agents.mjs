// The agents at work in a live run, from its ticket steps and agent streams, and its free slots.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../../update-gh-board/board.mjs';
import { changedMs, listFiles, readJson, readText } from '../../runner/files.mjs';
import { slotCount } from '../../runner/run-files/runlog.mjs';
import { overlap } from '../../runner/pause/peers.mjs';
import { webuiPipeline } from '../../runner/pipeline/pipeline-copy.mjs';
import { readStream, streamEvents } from '../../agent-streams/stream/stream.mjs';
import { checkStages, stageIndex, stageKindOf, stagesOf, workersOf } from '../agents/webui-stages.mjs';

export { pauseModel } from '../../runner/pause/pause.mjs';

const DEFAULT_SLOTS_MAX = 8;

/**
 * The highest slot count the Web UI sets: `swarm.slotsMax` of the board config.
 * @param {{ swarm?: { slotsMax?: number } } | null | undefined} cfg
 */
export const slotsMax = (cfg) => cfg?.swarm?.slotsMax ?? DEFAULT_SLOTS_MAX;

/** The slot limit of the board config; a root with no config has the default one. */
function maxSlots(root) {
  try {
    return slotsMax(loadConfig(root));
  } catch {
    return slotsMax(null);
  }
}

/** The slot count the runner has, the one an untaken request asks for, and the limit. */
export function slotsModel(root, dir, { key, lines }, cfg = undefined) {
  const asked = readJson(path.join(dir, `${key}.slots.json`))?.slots;
  const pending = Number.isInteger(asked) && asked > 0 ? asked : null;
  return { now: slotCount(lines), pending, max: cfg === undefined ? maxSlots(root) : slotsMax(cfg) };
}

/** The names of a work step that are no role names. */
const STEP_ROLE = { code: 'coder', test: 'tester' };

/** The agents that run in the step of `ticket`, from its pipeline. A merge, gates or squash step has none. */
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

/**
 * The worktree an agent works in: that of its role, else the integration one. `tickets` are those of the run
 * state; `pipeline` is what the Web UI draws of the run.
 */
export function worktreeOf(a, { tickets, pipeline }) {
  const T = tickets[a.ticket];
  const workers = workersOf(T, T?.pipeline ? webuiPipeline(T.pipeline) : pipeline);
  const integration = workers.length === 1 ? workers[0] : 'merge';
  return `t${a.ticket}-${workers.includes(a.role) ? a.role : integration}`;
}

/** True when the last tool call has no result yet and is a command under `swarm.mjs lock`. */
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

/** The state of a running agent: `idle` until its stream has a tool call. */
function agentState(text, lastTool) {
  if (!lastTool) {
    return 'idle';
  }
  return waitsOnLock(text) ? 'lock' : 'working';
}

/**
 * The newest stream of the agent of `role` that has no result yet, or whose process the runner still waits for
 * (`<stream>.open`); a split review has one per part. Null when
 * every stream ended; '' when there is none. A role with the agent definition of another name has it in the
 * stream name before its own.
 */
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
      // No stream yet: the agent waits for a slot of the run, and holds no agent budget.
      lastTool,
      queued: text === '',
    },
  ];
}

/**
 * The merger agent of the catch-up run `run` of parent `n`, while its stream has no end; else null. `state` is that
 * of the run, with the `tier` and the `stepAt` of the catch-up.
 */
export function catchUpMerger({ root, run, n, state }) {
  const dir = path.join(root, '.claude', 'swarm', run.key);
  const ticket = { n, tier: state?.tier, round: state?.tickets?.[n]?.rounds ?? 0, stepAt: state?.stepAt ?? null };
  const stream = openStream(dir, n, { role: 'merger' });
  return run.live && stream ? agent({ dir, ticket }, { role: 'merger' })[0] : null;
}

/** The tickets that wait for a slot: resumed ones first, then the board's ready ones. */
function waiting(tickets, board) {
  const resume = tickets.filter((T) => T.phase === 'resume').map((T) => T.n);
  const busy = new Set(tickets.filter((T) => !['new', 'resume'].includes(T.phase)).map((T) => T.n));
  const ready = (board?.children ?? []).filter((c) => c.status === 'Ready' && !busy.has(c.n)).map((c) => c.n);
  return [...new Set([...resume, ...ready])];
}

/**
 * The cards of one running ticket. In a paused run, a ticket with no running agent holds at its step; a hard
 * pause cut the agents whose streams have no result.
 */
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

/**
 * One entry per running role, then one per free slot (the slots are an agent budget) with the ticket it takes next.
 * `dir` holds the run's streams; `tickets` are the model's tickets; `pipeline` is that of the run.
 */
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

/** Each live run, with the files it shares with each other live run. */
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
