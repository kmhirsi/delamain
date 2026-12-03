// The chats that the Web UI can show: the orchestrator streams and the transcripts of interactive sessions.
import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { readGeminiTranscript } from '../providers/gemini-stream.mjs';
import { listProviders } from '../providers/index.mjs';
import { readTranscript, streamEvents } from '../runner/stream.mjs';
import { changedMs, listFiles, readText } from '../runner/files.mjs';

/** Only the end of a long transcript is read and shown. */
const TAIL_BYTES = 2 * 1024 * 1024;
const MESSAGES_MAX = 300;
const MESSAGE_MAX = 4000;
const DAY_MS = 24 * 60 * 60e3;
const GEMINI_SCAN_DEPTH = 4;
const GEMINI_EVENT_TYPES = new Set(['init', 'message', 'tool_use', 'tool_result', 'error']);
const CLAUDE_EVENT_TYPES = new Set(['user', 'assistant', 'system']);

const clip = (text) => (text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}…` : text);

const clipInput = (input) =>
  input && typeof input === 'object' && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? clip(v) : v]))
    : {};

function targetOf(input) {
  const target = input?.file_path ?? input?.path ?? input?.command ?? input?.pattern ?? input?.query ?? '';
  return String(target)
    .replaceAll(/\s*\n\s*/gu, ' ')
    .slice(0, 100);
}

function contentText(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

/** True when `text` looks like Gemini CLI `stream-json` output rather than Claude Code JSONL. */
function isGeminiStream(text) {
  for (const event of streamEvents(text)) {
    if (GEMINI_EVENT_TYPES.has(event.type)) {
      return true;
    }
    if (CLAUDE_EVENT_TYPES.has(event.type)) {
      return false;
    }
  }
  return false;
}

/** Parse a stream-json transcript using the requested provider, or auto-detecting Gemini vs Claude when omitted. */
export function readProviderTranscript(text, provider) {
  const useGemini = provider === 'gemini' || (!provider && isGeminiStream(text));
  return useGemini ? readGeminiTranscript(text) : readTranscript(text);
}

/** Parse a Gemini CLI interactive `session-*.json` chat file into `{ sessionId, busy, messages }`. */
function readGeminiSessionJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { sessionId: null, busy: false, messages: [] };
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.messages)) {
    return { sessionId: null, busy: false, messages: [] };
  }
  const sessionId =
    typeof (data.sessionId ?? data.session_id) === 'string' ? (data.sessionId ?? data.session_id) : null;
  const messages = [];
  for (const m of data.messages) {
    if (!m || typeof m !== 'object') {
      continue;
    }
    const t = m.timestamp ?? m.t ?? null;
    const role = String(m.type ?? m.role ?? '');
    const msgText = contentText(m.content ?? m.parts ?? m.text ?? '');
    if (role === 'user') {
      if (msgText.trim()) {
        messages.push({ t, kind: 'user', text: clip(msgText.trim()) });
      }
    } else if (role === 'gemini' || role === 'assistant' || role === 'model') {
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          if (!tc || typeof tc !== 'object') {
            continue;
          }
          const input = tc.args ?? tc.input ?? tc.parameters ?? {};
          messages.push({
            t: tc.timestamp ?? t,
            kind: 'tool',
            text: targetOf(input),
            tool: { name: String(tc.name ?? tc.tool_name ?? ''), input: clipInput(input) },
          });
          if (tc.result !== undefined) {
            const resText = typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result);
            messages.push({ t: tc.timestamp ?? t, kind: 'result', text: clip(resText) });
          }
        }
      }
      if (msgText.trim()) {
        messages.push({ t, kind: 'assistant', text: clip(msgText) });
      }
    } else if (role === 'tool' || role === 'tool_use') {
      const input = m.args ?? m.input ?? m.parameters ?? {};
      messages.push({
        t,
        kind: 'tool',
        text: targetOf(input),
        tool: { name: String(m.name ?? m.tool_name ?? ''), input: clipInput(input) },
      });
    } else if (role === 'result' || role === 'tool_result') {
      const resText = msgText || (typeof m.output === 'string' ? m.output : '');
      if (resText) {
        messages.push({ t, kind: 'result', text: clip(resText) });
      }
    }
  }
  return { sessionId, busy: false, messages };
}

/** At most the last `max` bytes of `file` (with `head`, the first ones); '' when it cannot be read. */
export function readPart(file, max, head = false) {
  let fd = null;
  try {
    fd = openSync(file, 'r');
    const { size } = fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, max));
    const read = readSync(fd, buffer, 0, buffer.length, head ? 0 : size - buffer.length);
    return buffer.toString('utf8', 0, read);
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}

const cache = new Map();

/** `readTranscript` of the end of `file`, read again only when the file changed. */
function transcriptOf(file, provider) {
  let stamp = '';
  try {
    const { mtimeMs, size } = statSync(file);
    stamp = `${mtimeMs}/${size}`;
  } catch {
    // A missing file reads as an empty chat.
  }
  const key = `${provider ?? 'auto'}:${file}`;
  const cached = cache.get(key);
  if (cached?.stamp === stamp) {
    return cached.value;
  }
  const text = readPart(file, TAIL_BYTES);
  const read = file.endsWith('.json') ? readGeminiSessionJson(text) : readProviderTranscript(text, provider);
  const value = { ...read, messages: read.messages.slice(-MESSAGES_MAX) };
  cache.set(key, { stamp, value });
  return value;
}

/** The last lines of the error output of a turn that ended with no result. */
const failureNote = (stream) =>
  ['The process ended before its result.', ...readText(`${stream}.err`).trim().split('\n').slice(-5)].join('\n').trim();

/** Recursively discover Gemini interactive session files (`session-*.json`, `chats/*.json`, `*.jsonl`) under `dir`. */
function findGeminiSessionFiles(dir, depth = 0, out = []) {
  if (depth > GEMINI_SCAN_DEPTH) {
    return out;
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  const inChats = path.basename(dir) === 'chats';
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findGeminiSessionFiles(full, depth + 1, out);
    } else if (entry.isFile()) {
      const isJsonl = /^[\w-]+\.jsonl$/u.test(entry.name);
      const isJson = inChats ? /^[\w-]+\.json$/u.test(entry.name) : /^session-[\w-]+\.json$/u.test(entry.name);
      if (isJsonl || isJson) {
        out.push(full);
      }
    }
  }
  return out;
}

/** Resolve a Gemini interactive session `id` to its log file under `folder`, or null if missing. */
function findGeminiSessionFile(folder, session) {
  const files = findGeminiSessionFiles(folder);
  for (const file of files) {
    const stem = path.basename(file, path.extname(file));
    if (stem === session) {
      return file;
    }
  }
  for (const file of files) {
    if (!file.endsWith('.json')) {
      continue;
    }
    const parsed = readGeminiSessionJson(readPart(file, TAIL_BYTES, true));
    if (parsed.sessionId === session) {
      return file;
    }
  }
  return null;
}

/** The attached chat of an interactive session: read-only. */
function sessionChat(folder, session, provider) {
  const file = provider === 'gemini' ? findGeminiSessionFile(folder, session) : path.join(folder, `${session}.jsonl`);
  if (!file || !changedMs(file)) {
    return null;
  }
  const { busy, messages } = transcriptOf(file, provider);
  return { id: `s:${session}`, readOnly: true, live: false, busy, queued: 0, note: '', messages };
}

/** The attached chat of the Provider that holds `session`; null when none does. */
function anySessionChat(folderFor, session) {
  for (const provider of listProviders()) {
    const chat = sessionChat(folderFor(provider), session, provider);
    if (chat) {
      return chat;
    }
  }
  return null;
}

/**
 * The chat `id`: `p<parent>` of an orchestrator, `s:<session>` of an attached transcript; null for no such one.
 * Each is read with its own Provider; `fallback` is that of a record with none.
 */
export function chatOf({ root, folderFor, store, procs, fallback }, id) {
  const session = /^s:(?<id>[\w-]+)$/u.exec(id)?.groups.id;
  if (session) {
    return anySessionChat(folderFor, session);
  }
  const parent = /^p(?<n>\d+)$/u.exec(id)?.groups.n;
  const record = parent && procs.withSession(store.get(Number(parent)));
  if (!record) {
    return null;
  }
  const stream = path.resolve(root, record.stream);
  const { busy, messages } = transcriptOf(stream, record.provider ?? fallback);
  const live = procs.live(record);
  const note = !live && busy ? failureNote(stream) : '';
  return { id, readOnly: false, live, busy: live, queued: procs.queued(record.parent), note, messages };
}

/** Discover recent interactive Gemini session logs under `folder`, skipping ids in `skip`, newest first. */
function geminiSessionList(folder, skip) {
  const cutoff = Date.now() - DAY_MS;
  const items = [];
  const seen = new Set();
  const files = findGeminiSessionFiles(folder)
    .map((file) => ({ file, at: changedMs(file) }))
    .filter((s) => s.at > cutoff)
    .toSorted((a, b) => b.at - a.at);

  for (const { file, at } of files) {
    const stem = path.basename(file, path.extname(file));
    const head = file.endsWith('.json')
      ? readGeminiSessionJson(readPart(file, TAIL_BYTES, true))
      : readGeminiTranscript(readPart(file, 128 * 1024, true));
    const id = file.endsWith('.json') && head.sessionId && /^[\w-]+$/u.test(head.sessionId) ? head.sessionId : stem;
    if (skip.has(id) || skip.has(stem) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const title = head.messages.find((m) => m.kind === 'user')?.text ?? '';
    items.push({ id, t: new Date(at).toISOString(), title: title.slice(0, 80) });
  }
  return items;
}

/** The transcripts in `folder` that changed in the last 24 h and are not in `skip`, the newest first. */
export function sessionList(folder, skip = new Set(), provider) {
  if (provider === 'gemini') {
    return geminiSessionList(folder, skip);
  }
  return listFiles(folder)
    .filter((f) => /^[\w-]+\.jsonl$/u.test(f))
    .map((f) => ({ id: f.slice(0, -'.jsonl'.length), at: changedMs(path.join(folder, f)) }))
    .filter((s) => s.at > Date.now() - DAY_MS && !skip.has(s.id))
    .toSorted((a, b) => b.at - a.at)
    .map(({ id, at }) => {
      const head = readTranscript(readPart(path.join(folder, `${id}.jsonl`), 128 * 1024, true));
      const title = head.messages.find((m) => m.kind === 'user')?.text ?? '';
      return { id, t: new Date(at).toISOString(), title: title.slice(0, 80) };
    });
}
