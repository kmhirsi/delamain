// The records of an orchestrator for its feed: one per session of the feature, from the streams and the spend ledger.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { choiceFile } from '../../runner/ladder/backup.mjs';
import { answerFile, askDir, DEFAULT_TIMEOUT_MIN, requestFile } from '../../runner/pause/decisions.mjs';
import { listFiles, readJson, readText } from '../../runner/files.mjs';
import { optimizerRows, readEvents } from '../../runner/optimizer/optimizer-events.mjs';
import { actionText, ticketOfAction } from '../v2/views/inspector/orch-feed.mjs';
import { readPart } from '../model/webui-transcripts.mjs';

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
      .filter((f) => f.startsWith(`p${parent}-`) && f.endsWith('.jsonl') && !f.endsWith('.in.jsonl'))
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

/** The most of a streaming message that the feed carries. */
const PARTIAL_MAX = 4000;
/** The end of a stream that is read for the partial text. */
const PARTIAL_TAIL = 64 * 1024;

/**
 * The text of the assistant message that streams at the end of `text` (a stream with `--include-partial-messages`):
 * the text deltas since the last whole message, tool result, user line or result. '' when no message is in flight.
 * @param {string} text
 */
export function partialOf(text) {
  let said = '';
  for (const line of text.split('\n')) {
    let event = null;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.parent_tool_use_id || event?.isSidechain) {
      continue;
    }
    if (event?.type === 'stream_event') {
      const inner = event.event ?? {};
      if (inner.type === 'message_start') {
        said = '';
      } else if (inner.type === 'content_block_delta' && inner.delta?.type === 'text_delta') {
        said += String(inner.delta.text ?? '');
      }
    } else if (['assistant', 'user', 'result'].includes(event?.type)) {
      said = '';
    }
  }
  return said.length > PARTIAL_MAX ? `…${said.slice(-PARTIAL_MAX)}` : said;
}

/** The partial text at the end of the stream `file`. */
function partialOfFile(file) {
  const text = readPart(file, PARTIAL_TAIL);
  // A tail that starts inside a line drops that line.
  const whole = text.length >= PARTIAL_TAIL ? text.slice(text.indexOf('\n') + 1) : text;
  return partialOf(whole);
}

/**
 * The session records of the orchestrator of `parent`, the oldest first. With `chats` false they hold actions and
 * spend only.
 */
export function feedRecords({ root, dir, record, adapter, chats }, parent) {
  const spend = spendOf(root, parent);
  const sessions = sessionsOf({ root, dir, record }, parent);
  return sessions.map(([file, session], at) => {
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
      // Only the latest session streams, and only to a page that may show the text.
      partial: chats && at === sessions.length - 1 ? partialOfFile(file) : '',
    };
  });
}
