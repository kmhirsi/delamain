import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider } from '../../providers/index.mjs';
import { readJson } from '../../runner/interface-files.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { appendUsage } from '../../agent-streams/usage/ledger.mjs';
import { resolveModelChoice } from '../model/webui-providers.mjs';

const since = (now, before) => Math.round((now >= before ? now - before : now) * 1e9) / 1e9;

const NONE = { usd: 0, usage: {} };

function turnsOf(provider, text) {
  const turns = [];
  let lines = [];
  for (const line of text.split('\n')) {
    lines.push(line);
    if (line.includes('"result"') && provider.readStream(line).result) {
      const segment = lines.join('\n');
      turns.push({ segment, stream: provider.readStream(segment) });
      lines = [];
    }
  }
  return turns;
}

function recordOf({ provider, cfg, record, text }, turn, previous) {
  const model = resolveModelChoice(record.model, cfg, provider.id) ?? 'tier3';
  const before = previous
    ? { usd: provider.costOf(previous.stream, model, cfg).usd, usage: previous.stream.usage }
    : NONE;
  const usage = Object.fromEntries(
    Object.entries(turn.stream.usage).map(([name, count]) => [name, since(count, before.usage[name] ?? 0)]),
  );
  const ctx = {
    t: new Date().toISOString(),
    key: `p${record.parent}`,
    role: 'orchestrator',
    model,
    effort: null,
    limitWaitMs: 0,
  };
  const cost = () => {
    const total = provider.costOf(turn.stream, model, cfg);
    return { usd: since(total.usd, before.usd), estimate: total.estimate };
  };
  return {
    ...usageRecord({ ...turn.stream, usage }, ctx, cost),
    parent: record.parent,
    provider: provider.id,
    sessionId: turn.stream.result.session_id ?? record.sessionId ?? provider.readTranscript(text).sessionId,
  };
}

const sizeOf = (file) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

function account({ root, readCfg }, record, done) {
  const file = path.resolve(root, record.stream);
  const cfg = readCfg();
  const provider = getProvider(cfg, record.provider);
  const text = sizeOf(file) > 0 ? readFileSync(file, 'utf8') : '';
  const turns = turnsOf(provider, text);
  const from = done ?? (record.ledger ? 0 : turns.length);
  for (let i = from; i < turns.length; i++) {
    const line = recordOf({ provider, cfg, record, text }, turns[i], turns[i - 1]);
    appendUsage(path.join(root, '.claude', 'swarm'), line);
  }
  return Math.max(from, turns.length);
}

export function spendLedger({ root, dir, store, readCfg, written = () => {} }) {
  const countsFile = path.join(dir, 'spend.json');
  const seen = new Map();
  return () => {
    for (const record of store.all()) {
      const file = path.resolve(root, record.stream);
      const size = sizeOf(file);
      if (seen.get(file) === size) {
        continue;
      }
      try {
        const counts = readJson(countsFile) ?? {};
        const name = path.basename(file);
        const done = account({ root, readCfg }, record, counts[name]);
        if (done !== counts[name]) {
          writeFileSync(countsFile, JSON.stringify({ ...counts, [name]: done }));
          if (done > (counts[name] ?? (record.ledger ? 0 : done))) {
            written(record.parent);
          }
        }
        seen.set(file, size);
      } catch (error) {
        appendFileSync(
          `${file}.err`,
          `spend not recorded: ${error.message}
`,
        );
      }
    }
  };
}
