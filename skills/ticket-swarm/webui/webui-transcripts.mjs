// The chats that the Web UI can show: the orchestrator streams and the transcripts of interactive sessions.
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { claudeProvider } from '../providers/claude.mjs';
import { listProviders } from '../providers/index.mjs';
import { changedMs, listFiles, readText } from '../runner/files.mjs';

/** Only the end of a long transcript is read and shown. */
const TAIL_BYTES = 2 * 1024 * 1024;
const MESSAGES_MAX = 300;
const DAY_MS = 24 * 60 * 60e3;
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

/** `readTranscript` of Provider `adapter` of the end of `file`, read again only when the file changed. */
function transcriptOf(file, adapter = claudeProvider) {
  let stamp = '';
  try {
    const { mtimeMs, size } = statSync(file);
    stamp = `${mtimeMs}/${size}`;
  } catch {
    // A missing file reads as an empty chat.
  }
  const cached = cache.get(file);
  if (cached?.stamp === stamp && cached.reader === adapter.readTranscript) {
    return cached.value;
  }
  const text = readPart(file, TAIL_BYTES);
  const read = adapter.readTranscript(text);
  const value = { ...read, messages: read.messages.slice(-MESSAGES_MAX) };
  cache.set(file, { stamp, reader: adapter.readTranscript, value });
  return value;
}

/** The last lines of the error output of a turn that ended with no result. */
const failureNote = (stream) =>
  ['The process ended before its result.', ...readText(`${stream}.err`).trim().split('\n').slice(-5)].join('\n').trim();

/** The transcript of `session` in `folder` of Provider `adapter`. */
const sessionFile = (folder, session, adapter = claudeProvider) =>
  adapter.sessionFile?.(folder, session) ?? path.join(folder, `${session}.jsonl`);

/** The attached chat of an interactive session: read-only. */
function sessionChat(folder, session, adapter) {
  if (!folder) {
    return null;
  }
  const file = sessionFile(folder, session, adapter);
  if (!changedMs(file)) {
    return null;
  }
  const { busy, messages } = transcriptOf(file, adapter);
  return { id: `s:${session}`, readOnly: true, live: false, busy, queued: 0, note: '', messages };
}

/** The attached chat of the Provider that holds `session`; null when none does. */
function anySessionChat(folderFor, adapter, session) {
  for (const provider of listProviders()) {
    const chat = sessionChat(folderFor(provider), session, adapter?.(provider));
    if (chat) {
      return chat;
    }
  }
  return null;
}

/**
 * The chat `id`: `p<parent>` of an orchestrator, `s:<session>` of an attached transcript; null for no such one.
 */
export function chatOf({ root, folderFor, adapter, store, procs }, id) {
  const session = /^s:(?<id>[\w-]+)$/u.exec(id)?.groups.id;
  if (session) {
    return anySessionChat(folderFor, adapter, session);
  }
  const parent = /^p(?<n>\d+)$/u.exec(id)?.groups.n;
  const record = parent && procs.withSession(store.get(Number(parent)));
  if (!record) {
    return null;
  }
  const stream = path.resolve(root, record.stream);
  const { busy, messages } = transcriptOf(stream, adapter?.(record.provider));
  const live = procs.live(record);
  const note = !live && busy ? failureNote(stream) : '';
  return { id, readOnly: false, live, busy: live, queued: procs.queued(record.parent), note, messages };
}

/** The transcripts of Provider `adapter` in `folder` that changed in the last 24 h and are not in `skip`, the newest first. */
export function sessionList(folder, skip = new Set(), adapter = claudeProvider) {
  // A Claude Code folder holds both `<id>.jsonl` and a `<id>` folder: each id counts once.
  return [...new Set(listFiles(folder).map((f) => f.replace(/\.jsonl$/u, '')))]
    .filter((id) => /^[\w-]+$/u.test(id))
    .map((id) => ({ id, at: changedMs(sessionFile(folder, id, adapter)) }))
    .filter((s) => s.at > Date.now() - DAY_MS && !skip.has(s.id))
    .toSorted((a, b) => b.at - a.at)
    .map(({ id, at }) => {
      const head = adapter.readTranscript(readPart(sessionFile(folder, id, adapter), 128 * 1024, true));
      const title = head.messages.find((m) => m.kind === 'user')?.text ?? '';
      return { id, t: new Date(at).toISOString(), title: title.slice(0, 80) };
    });
}
