import { createHash } from 'node:crypto';
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { readJson, readLines } from '../../runner/interface-files.mjs';
import { tierKey } from '../../runner/interface-ladder.mjs';
import { processLive } from './webui-procs.mjs';
import { actionText, isRead, ticketOfAction } from './webui-orch-feed-text.mjs';
import { transcriptOf } from '../model/webui-transcripts.mjs';
import { orchestratorSpend } from '../model/webui-usage.mjs';

function configOf(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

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

function lastActionOf(messages) {
  const last = messages.findLast((m) => m.kind === 'tool' || m.kind === 'assistant');
  if (!last) {
    return null;
  }
  return last.kind === 'tool' ? `${last.tool.name} ${last.text}`.trim() : last.text.trim().split('\n')[0];
}

const ACTIONS = 20;

function keyOf({ t, tool }) {
  const call = JSON.stringify([t ?? null, tool.name, tool.input?.parameters ?? tool.input ?? null]);
  return createHash('sha256').update(call).digest('hex').slice(0, 16);
}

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

function tierOf(choice = 'tier3') {
  return tierKey(choice) ?? String(choice);
}

const endsItsTurn = ({ pauseTold }, { busy }) => Boolean(busy && pauseTold && (!pauseTold.over || pauseTold.deaf));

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
      ...(endsItsTurn(record, read) && { ending: true }),
    };
    found.push({ parent: feature.n, ...feature.orchestrator });
  }
  return found.toSorted((a, b) => a.parent - b.parent);
}
