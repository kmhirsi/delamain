// The records of an orchestrator for its feed: one per session of the feature, from the streams and the spend ledger.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { choiceFile } from '../runner/backup.mjs';
import { answerFile, askDir, DEFAULT_TIMEOUT_MIN, requestFile } from '../runner/decisions.mjs';
import { listFiles, readJson, readText } from '../runner/files.mjs';
import { optimizerRows, readEvents } from '../runner/optimizer-events.mjs';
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

/** The sources of a question of an orchestrator: the question tool and `swarm.mjs ask`. */
const ASKED = new Set(['question', 'ask']);

/** Question `id` of run `key` as a card; null for another request, and for one that ended with no answer. */
function questionOf(dir, id, key, now) {
  const request = readJson(requestFile(dir, id));
  if (request?.key !== key || !ASKED.has(request.source) || typeof request.text !== 'string') {
    return null;
  }
  const { text, since, timeoutMin = DEFAULT_TIMEOUT_MIN, options = [] } = request;
  const fallback = typeof request.default === 'string' ? request.default : null;
  const ends = timeoutMin === null ? Infinity : Date.parse(since) + timeoutMin * 60e3;
  const given = readJson(answerFile(dir, id))?.label;
  const ended = now.getTime() >= ends;
  const answer = typeof given === 'string' ? given : ended ? fallback : null;
  if (ended && answer === null) {
    return null;
  }
  const deadline = fallback !== null && Number.isFinite(ends) ? new Date(ends).toISOString() : null;
  // An interactive session cannot be answered from the Web UI.
  return { id, key, text, since, deadline, fallback, answer, options: request.interactive ? [] : options };
}

/** The questions of the orchestrator of `parent`, open and answered, the oldest first. */
export function feedQuestions(root, parent, now = new Date()) {
  const dir = path.join(root, '.claude', 'swarm');
  return listFiles(askDir(dir))
    .filter((f) => f.endsWith('.json') && !f.endsWith('.answer.json'))
    .map((f) => questionOf(dir, f.slice(0, -'.json'.length), `p${parent}`, now))
    .filter(Boolean)
    .toSorted((a, b) => String(a.since).localeCompare(String(b.since)));
}

/** The optimizer's answers in the run of `parent`, the oldest first. */
export function feedOptimizer(root, parent) {
  const dir = path.join(root, '.claude', 'swarm');
  const key = `p${parent}`;
  return optimizerRows(readEvents(dir, key), { key, tickets: readJson(path.join(dir, `${key}.json`))?.tickets });
}

/** The optimizer switch of the run of `parent`: a pending change over the saved one; on with neither. */
export function optimizerSwitch(root, parent) {
  const dir = path.join(root, '.claude', 'swarm');
  const request = readJson(choiceFile(dir, `p${parent}`));
  return (request?.optimizer ?? readJson(path.join(dir, `p${parent}.json`))?.optimizer) !== false;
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
