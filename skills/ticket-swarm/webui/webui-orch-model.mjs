// The orchestrator of each delegated feature for the Web UI: its state, model, spend and last action.
import path from 'node:path';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../providers/index.mjs';
import { readJson, readLines } from '../runner/files.mjs';
import { MODELS } from '../runner/ladder.mjs';
import { processLive } from './webui-procs.mjs';
import { transcriptOf } from './webui-transcripts.mjs';
import { orchestratorSpend } from './webui-usage.mjs';

/** @typedef {'turn' | 'idle' | 'stopped' | 'dead'} OrchState */
/**
 * `question` is true while a question of the orchestrator is open.
 * @typedef {{ parent: number, state: OrchState, model: string, tokens: number, costUsd: number,
 *   lastAction: string | null, question: boolean }} Orchestrator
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

/** The tier of the model that the record names, else that name. */
function tierOf(choice = 'opus') {
  return MODELS.find((m) => String(choice).toLowerCase().includes(m)) ?? String(choice);
}

/**
 * Sets `orchestrator` on each feature that has an orchestrator record, and returns them by parent number.
 * @param {{ root: string, features: { n: number }[], decisions: { key: string, source?: string }[],
 *   pidAlive: (pid: number) => boolean }} input
 * @returns {Orchestrator[]}
 */
export function orchestratorsModel({ root, features, decisions, pidAlive }) {
  const dir = path.join(root, '.claude', 'swarm');
  const cfg = configOf(root);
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
    feature.orchestrator = {
      state: stateOf(root, record, read, pidAlive),
      model: tierOf(record.model),
      tokens,
      costUsd,
      lastAction: lastActionOf(read.messages),
      question: decisions.some((d) => d.key === `p${feature.n}` && d.source !== 'runner'),
    };
    found.push({ parent: feature.n, ...feature.orchestrator });
  }
  return found.toSorted((a, b) => a.parent - b.parent);
}
