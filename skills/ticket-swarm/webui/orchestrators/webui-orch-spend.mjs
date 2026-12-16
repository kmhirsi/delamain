// The spend of the orchestrator turns: one `usage.jsonl` record per `result` event of a stream.
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider } from '../../providers/index.mjs';
import { readJson } from '../../runner/interface-files.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { resolveModelChoice } from '../model/webui-providers.mjs';

/** A difference of two running totals, without the noise of floating point; all of `now` after a restart at zero. */
const since = (now, before) => Math.round((now >= before ? now - before : now) * 1e9) / 1e9;

const NONE = { usd: 0, usage: {} };

/**
 * The turns of a stream, one per `result` event: the Provider's reading of the lines since the previous one.
 * A line that the CLI still writes is not a result yet.
 */
function turnsOf(provider, text) {
  const turns = [];
  let lines = [];
  for (const line of text.split('\n')) {
    lines.push(line);
    // Only a line that names a result can be one: the others are not worth a parse.
    if (line.includes('"result"') && provider.readStream(line).result) {
      const segment = lines.join('\n');
      turns.push({ segment, stream: provider.readStream(segment) });
      lines = [];
    }
  }
  return turns;
}

/** The record of one turn: what it used since the running totals of the `previous` one. */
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

/**
 * Append the record of each `result` event that the stream of `record` has and the ledger lacks. `done` is how many
 * it has already; without one, a session from before the ledger had orchestrators counts all as done. Returns the
 * new count.
 */
function account({ root, readCfg }, record, done) {
  const file = path.resolve(root, record.stream);
  const cfg = readCfg();
  const provider = getProvider(cfg, record.provider);
  const text = sizeOf(file) > 0 ? readFileSync(file, 'utf8') : '';
  const turns = turnsOf(provider, text);
  const from = done ?? (record.ledger ? 0 : turns.length);
  for (let i = from; i < turns.length; i++) {
    const line = recordOf({ provider, cfg, record, text }, turns[i], turns[i - 1]);
    appendFileSync(
      path.join(root, '.claude', 'swarm', 'usage.jsonl'),
      `${JSON.stringify(line)}
`,
    );
  }
  return Math.max(from, turns.length);
}

/**
 * Returns the function that brings the spend ledger of the repo `root` up to date with each orchestrator stream.
 * Run it before a turn starts or a session is replaced. The counts are kept in `spend.json` of `dir`, apart from
 * the orchestrator records; a stream is read again only after it grew. `written(parent)` runs after new records.
 */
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
          // A first look at an old session counts its turns with no record.
          if (done > (counts[name] ?? (record.ledger ? 0 : done))) {
            written(record.parent);
          }
        }
        seen.set(file, size);
      } catch (error) {
        // The ledger must not stop a turn.
        appendFileSync(
          `${file}.err`,
          `spend not recorded: ${error.message}
`,
        );
      }
    }
  };
}
