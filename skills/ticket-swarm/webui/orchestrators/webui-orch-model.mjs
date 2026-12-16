// The orchestrator of each delegated feature for the Web UI: its state, model, spend and last action.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { readJson, readLines } from '../../runner/interface-files.mjs';
import { LEGACY_TIERS, tierKey } from '../../runner/interface-ladder.mjs';
import { processLive } from './webui-procs.mjs';
import { actionText, isRead, ticketOfAction } from './webui-orch-feed-text.mjs';
import { transcriptOf } from '../model/webui-transcripts.mjs';
import { orchestratorSpend } from '../model/webui-usage.mjs';

/** @typedef {'turn' | 'idle' | 'stopped' | 'dead'} OrchState */
/**
 * `question` is true while a question of the orchestrator is open.
 * @typedef {{ parent: number, state: OrchState, model: string, tokens: number, costUsd: number,
 *   lastAction: string | null, question: boolean,
 *   actions?: { id: string, ticket: number, text: string, read: boolean }[] }} Orchestrator
 */

function configOf(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

/**
 * The state of `record`: a turn that ended is idle; one with no result and no process is dead, or stopped when it
 * ended with its feature.
 */
function stateOf(root, record, { busy, messages }, pidAlive) {
  if (record.stopped) {
    return 'stopped';
  }
  if (!busy && messages.length > 0) {
    return 'idle';
  }
  if (processLive(root, record, pidAlive)) {
    return 'turn';
  }
  return record.ended ? 'stopped' : 'dead';
}

/** The last tool call or text of the orchestrator; null with none. */
function lastActionOf(messages) {
  const last = messages.findLast((m) => m.kind === 'tool' || m.kind === 'assistant');
  if (!last) {
    return null;
  }
  return last.kind === 'tool' ? `${last.tool.name} ${last.text}`.trim() : last.text.trim().split('\n')[0];
}

/** How many of the latest actions on tickets the model carries, for the flights and stamps. */
const ACTIONS = 20;

/**
 * The time, tool and input of a tool call, hashed: the input can hold chat text. A step that `agy` sends again adds
 * to what it says of the call, but keeps its `parameters`.
 */
function keyOf({ t, tool }) {
  const call = JSON.stringify([t ?? null, tool.name, tool.input?.parameters ?? tool.input ?? null]);
  return createHash('sha256').update(call).digest('hex').slice(0, 16);
}

/**
 * The latest tool calls that name a ticket. An `id` comes from the call itself, not from its place: the messages are
 * the tail of the stream, so places move as it grows. Equal calls count from the oldest.
 */
function actionsOf(messages, parent) {
  const seen = new Map();
  return messages
    .flatMap((m) => {
      const ticket = m.kind === 'tool' ? ticketOfAction(m, parent) : null;
      if (!ticket) {
        return [];
      }
      const key = keyOf(m);
      const nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      return [{ id: `${key}#${nth}`, ticket, text: actionText(m), read: isRead(m) }];
    })
    .slice(-ACTIONS);
}

/**
 * The tier of the model that the record names (a tier, or a model ID such as `claude-opus-4` of a record made
 * before tiers), else that name.
 */
function tierOf(choice = 'tier3') {
  const name = String(choice).toLowerCase();
  const legacy = Object.keys(LEGACY_TIERS).find((old) => name.includes(old));
  return tierKey(name) ?? (legacy ? LEGACY_TIERS[legacy] : String(choice));
}

/**
 * Sets `orchestrator` on each feature that has an orchestrator record, and returns them by parent number.
 * @param {{ root: string, features: { n: number }[], decisions: { key: string, source?: string }[],
 *   pidAlive: (pid: number) => boolean }} input
 * @returns {Orchestrator[]}
 */
export function orchestratorsModel({ root, features, decisions, pidAlive, cfg: given }) {
  const dir = path.join(root, '.claude', 'swarm');
  const cfg = given ?? configOf(root);
  const spend = orchestratorSpend(readLines(path.join(dir, 'usage.jsonl')));
  const found = [];
  for (const feature of features) {
    const record = readJson(path.join(dir, 'orch', `p${feature.n}.json`));
    if (!record) {
      continue;
    }
    const id = listProviders().includes(record.provider) ? record.provider : undefined;
    const read = record.stream
      ? transcriptOf(path.resolve(root, record.stream), getProvider(cfg, id))
      : { busy: false, messages: [] };
    const { costUsd = 0, tokens = 0 } = spend.get(feature.n) ?? {};
    const actions = actionsOf(read.messages, feature.n);
    feature.orchestrator = {
      state: stateOf(root, record, read, pidAlive),
      model: tierOf(record.model),
      tokens,
      costUsd,
      lastAction: lastActionOf(read.messages),
      question: decisions.some((d) => d.key === `p${feature.n}` && d.source !== 'runner'),
      ...(actions.length > 0 && { actions }),
    };
    found.push({ parent: feature.n, ...feature.orchestrator });
  }
  return found.toSorted((a, b) => a.parent - b.parent);
}
