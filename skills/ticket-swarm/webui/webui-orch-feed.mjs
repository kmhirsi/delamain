// The records of an orchestrator for its feed: one per session of the feature, from the streams and the spend ledger.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { listFiles, readText } from '../runner/files.mjs';
import { actionText, ticketOfAction } from './v2/orch-feed.mjs';

const cache = new Map();

/** `readTranscript` of Provider `adapter` of the whole `file`, read again only when the file changed. */
function wholeTranscript(file, adapter) {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // A missing stream reads as an empty session.
  }
  const cached = cache.get(file);
  if (cached?.length === text.length && cached.reader === adapter.readTranscript) {
    return cached.value;
  }
  const value = adapter.readTranscript(text);
  cache.set(file, { length: text.length, reader: adapter.readTranscript, value });
  return value;
}

/** The time in the name of a stream: `p<parent>-<ISO time with - for : and .>`. */
function startOf(name) {
  const found = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/u.exec(name);
  return found ? `${found[1]}T${found[2]}:${found[3]}:${found[4]}.${found[5]}Z` : null;
}

/** The spend records of the orchestrator of `parent`. */
function spendOf(root, parent) {
  return readText(path.join(root, '.claude', 'swarm', 'usage.jsonl'))
    .split('\n')
    .filter((line) => line.includes('"orchestrator"'))
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    })
    .filter((r) => r.role === 'orchestrator' && r.parent === parent);
}

/**
 * The streams of every session of `parent`, the oldest first: those of its `record` and the others in `dir`, of
 * which a later start dropped the record.
 */
function sessionsOf({ root, dir, record }, parent) {
  const known = record ? [...(record.earlier ?? []), record] : [];
  const byFile = new Map(
    listFiles(dir)
      .filter((f) => f.startsWith(`p${parent}-`) && f.endsWith('.jsonl'))
      .map((f) => [path.join(dir, f), { startedAt: startOf(f), provider: record?.provider }]),
  );
  for (const s of known) {
    byFile.set(path.resolve(root, s.stream), s);
  }
  return [...byFile].toSorted(([a, x], [b, y]) =>
    `${x.startedAt}${a.slice(0, -6)}`.localeCompare(`${y.startedAt}${b.slice(0, -6)}`),
  );
}

/** A message with no transcript text: an action keeps its tool, its summary and its ticket. */
const bare = (message, parent) => ({
  kind: 'tool',
  t: message.t,
  tool: { name: message.tool?.name },
  text: actionText(message),
  ticket: ticketOfAction(message, parent),
});

/**
 * The session records of the orchestrator of `parent`, the oldest first. With `chats` false they hold actions and
 * spend only.
 */
export function feedRecords({ root, dir, record, adapter, chats }, parent) {
  const spend = spendOf(root, parent);
  return sessionsOf({ root, dir, record }, parent).map(([file, session]) => {
    const { sessionId, messages } = wholeTranscript(file, adapter(session.provider));
    const id = session.sessionId ?? sessionId;
    const mine = id ? spend.filter((r) => r.sessionId === id) : [];
    return {
      parent,
      sessionId: id,
      startedAt: session.startedAt,
      provider: session.provider ?? null,
      usd: mine.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
      estimate: mine.some((r) => r.costEstimate),
      messages: chats ? messages : messages.filter((m) => m.kind === 'tool').map((m) => bare(m, parent)),
    };
  });
}
