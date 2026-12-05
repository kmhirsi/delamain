// The feed of an orchestrator, from its records: sessions with their spend, and rows that are an action (a tool
// call) or a message. Pure: the server uses it to cut a feed down while the chats are off, and the tab draws it.

/** @typedef {{ kind: string, t?: string | null, text?: string, ticket?: number | null,
 *   tool?: { name: string, input?: object } }} Message */
/** @typedef {{ parent?: number, sessionId?: string | null, startedAt?: string, provider?: string, usd?: number,
 *   estimate?: boolean, messages?: Message[] }} Record */

/** The `swarm.mjs` commands that take a ticket number. */
const SWARM_TICKET = /swarm\.mjs\s+(?:retry|debug|hold|release|unhold|split|model|answer|stop)\s+(?:p\d+\s+)?(\d+)\b/u;
const NAMED = [
  /(?:^|[\s("'])#(\d+)\b/u,
  /\bgh\s+issue\s+[\w-]+\s+(\d+)\b/u,
  SWARM_TICKET,
  /--(?:ticket|only)[\s=]+(?:ticket\/)?(\d+)\b/u,
  /\bticket\/(\d+)\b/u,
];
const INPUT_KEYS = ['ticket', 'issue', 'issue_number', 'n', 'number'];
/** Only these programs show their arguments in a summary: those of another one can hold any text. */
const SAFE_PROGRAMS = new Set(['swarm.mjs', 'board.mjs', 'gh', 'git']);

const commandOf = (tool) => (typeof tool?.input?.command === 'string' ? tool.input.command : '');

/** The ticket that the tool call of `message` names, other than `parent`; null with none. */
export function ticketOfAction(message, parent) {
  if (message.ticket) {
    return message.ticket;
  }
  const input = message.tool?.input ?? {};
  const given = INPUT_KEYS.map((key) => Number(input[key])).find((n) => Number.isInteger(n) && n > 0);
  const text = commandOf(message.tool) || message.text || '';
  const found = [given, ...NAMED.map((pattern) => Number(pattern.exec(text)?.[1]))];
  return found.find((n) => n > 0 && n !== parent) ?? null;
}

/** A command as its program and first plain words: no flag, no quoted text. */
function commandSummary(command) {
  const words = command.trim().split(/\s+/u);
  if (words[0] === 'node') {
    words.shift();
  }
  const program = words[0]?.split(/[/\\]/u).at(-1) ?? '';
  if (!SAFE_PROGRAMS.has(program)) {
    return /^[\w.-]+$/u.test(program) ? program : '';
  }
  const plain = [];
  for (const word of words.slice(1, 4)) {
    if (!/^[a-z\d][\w-]*$/iu.test(word)) {
      break;
    }
    plain.push(word);
  }
  return [program, ...plain].join(' ');
}

/** What an action did, with no transcript text: the tool, and the first words of a known command. */
export function actionText(message) {
  const name = message.tool?.name ?? '';
  const command = commandOf(message.tool);
  if (command) {
    return `${name} ${commandSummary(command)}`.trim();
  }
  // A message that was cut down already holds its summary.
  return message.tool?.input ? name : message.text || name;
}

function rowOf(message, { parent, chats }) {
  const t = message.t ?? null;
  if (message.kind === 'tool') {
    const ticket = ticketOfAction(message, parent);
    const detail = chats && message.tool?.input ? `${message.tool.name} ${message.text ?? ''}`.trim() : null;
    const href = ticket ? `#feature/${parent ?? ''}?sel=${ticket}` : null;
    return { type: 'action', t, text: detail ?? actionText(message), tool: message.tool?.name, ticket, href };
  }
  // A `result` is the output of a tool or the end of a turn: neither is a row.
  if (chats && (message.kind === 'user' || message.kind === 'assistant')) {
    return { type: 'message', t, from: message.kind === 'user' ? 'you' : 'orchestrator', text: message.text ?? '' };
  }
  return null;
}

/** The filters of the feed, each with the row type it keeps; null keeps all. */
export const FILTERS = [
  { id: 'all', name: 'All', type: null },
  { id: 'actions', name: 'Actions', type: 'action' },
  { id: 'messages', name: 'Messages', type: 'message' },
];

/** `feed` with only the rows that the filter `id` keeps. The sessions and their spend stay. */
export function filterFeed(feed, id) {
  const type = FILTERS.find((f) => f.id === id)?.type;
  if (!type) {
    return feed;
  }
  const sessions = feed.sessions.map((s) => ({ ...s, rows: s.rows.filter((row) => row.type === type) }));
  return { ...feed, sessions };
}

/**
 * The feed of the session records of one orchestrator, the oldest first. With `chats` false there are only actions
 * and spend. All but the latest session are `collapsed`.
 * @param {Record[]} records
 * @param {{ chats?: boolean, filter?: 'all' | 'actions' | 'messages', parent?: number }} [options]
 */
export function feedModel(records, { chats = true, filter = 'all', parent } = {}) {
  const sessions = (records ?? []).map((record, i) => ({
    id: record.sessionId ?? record.startedAt ?? String(i),
    startedAt: record.startedAt ?? null,
    provider: record.provider ?? null,
    usd: record.usd ?? 0,
    estimate: Boolean(record.estimate),
    collapsed: i < records.length - 1,
    rows: (record.messages ?? [])
      .map((message) => rowOf(message, { parent: parent ?? record.parent, chats }))
      .filter(Boolean),
  }));
  const usd = sessions.reduce((sum, s) => sum + s.usd, 0);
  return filterFeed({ sessions, usd }, filter);
}
