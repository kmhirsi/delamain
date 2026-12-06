// The feed of an orchestrator, from its records: sessions with their spend, and rows that are an action (a tool
// call), a message, a question card or an optimizer answer. Pure: the server uses it to cut a feed down while the chats are off, and the tab draws it.

/** @typedef {{ kind: string, t?: string | null, text?: string, ticket?: number | null,
 *   tool?: { name: string, input?: object } }} Message */
/** @typedef {{ parent?: number, sessionId?: string | null, startedAt?: string, provider?: string, usd?: number,
 *   estimate?: boolean, messages?: Message[] }} Record */

/** A call of a CLI by its script, its path quoted or not, or through `delamain`. */
const SWARM = /(?:swarm\.mjs["']?|\bdelamain\s+swarm)\s+/u.source;
const BOARD = /(?:board\.mjs["']?|\bdelamain\s+board)\s+/u.source;
const VERBS = '(?:retry|debug|hold|release|unhold|split|model|answer|stop)';

/** The swarm commands that take a ticket number, after the run key when there is one. */
const SWARM_TICKET = new RegExp(String.raw`${SWARM}${VERBS}\s+(?:p?\d+\s+)?(\d+)\b`, 'u');
/** The board commands that take a ticket number. */
const BOARD_TICKET = new RegExp(String.raw`${BOARD}(?:show|issue|status|planned|rounds|cost|done)\s+(\d+)\b`, 'u');
const NAMED = [
  /(?:^|[\s("'])#(\d+)\b/u,
  /\bgh\s+issue\s+[\w-]+\s+(\d+)\b/u,
  SWARM_TICKET,
  BOARD_TICKET,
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

/** The tool calls that change a ticket; every other one only reads it. */
const CHANGES = [
  new RegExp(String.raw`${SWARM}${VERBS}\b`, 'u'),
  /\bgh\s+issue\s+(?:edit|comment|close|reopen|create|delete)\b/u,
  new RegExp(String.raw`${BOARD}(?!list\b|show\b|get\b|view\b|json\b|issue\b)[a-z]`, 'u'),
];
const WRITERS = new Set(['Edit', 'Write']);

export const isRead = (message) =>
  !WRITERS.has(message.tool?.name) && !CHANGES.some((pattern) => pattern.test(commandOf(message.tool)));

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

/** The most of a tool call's input that a row shows when it opens. */
const INPUT_MAX = 1200;

/** The input of a tool call as text for the open row; null for none. */
function inputText(input) {
  if (!input || typeof input !== 'object' || Object.keys(input).length === 0) {
    return null;
  }
  const text = JSON.stringify(input, null, 2);
  return text.length > INPUT_MAX ? `${text.slice(0, INPUT_MAX)}…` : text;
}

function rowOf(message, { parent, chats }) {
  const t = message.t ?? null;
  if (message.kind === 'tool') {
    const ticket = ticketOfAction(message, parent);
    const detail = chats && message.tool?.input ? `${message.tool.name} ${message.text ?? ''}`.trim() : null;
    const href = ticket ? `#feature/${parent ?? ''}?sel=${ticket}` : null;
    const input = chats ? inputText(message.tool?.input) : null;
    return { type: 'action', t, text: detail ?? actionText(message), tool: message.tool?.name, ticket, href, input };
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
  // An open question waits for the owner: every filter keeps it. An answered one counts as a message.
  // What the optimizer did counts as an action.
  const keeps = (row) =>
    row.type === type ||
    (row.type === 'optimizer' && type === 'action') ||
    (row.type === 'question' && (row.answer === null || type === 'message'));
  const sessions = feed.sessions.map((s) => ({ ...s, rows: s.rows.filter(keeps) }));
  return { ...feed, sessions };
}

/** The time left until `deadline` as `m:ss`; `0:00` after it. */
export function countdown(deadline, now = Date.now()) {
  const left = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** The card of a question: each of its options is the `POST /action` request of the answer. */
function questionRow({ id, key, text, since, deadline = null, fallback = null, answer = null, options = [] }) {
  const answers = options.map((label) => ({ label, action: { key, action: 'answer', args: { id, label } } }));
  return { type: 'question', t: since ?? null, id, text, deadline, fallback, answer, answers };
}

/** Puts each optimizer answer in the session that ran then, by time. With no session, one holds them. */
function placeOptimizer(sessions, answers) {
  if (answers.length > 0 && sessions.length === 0) {
    sessions.push({ id: 'questions', startedAt: null, provider: null, usd: 0, estimate: false, rows: [] });
  }
  for (const row of answers) {
    const at = sessions.findLastIndex((s) => String(s.startedAt ?? '') <= String(row.t));
    const { rows } = sessions[Math.max(0, at)];
    const next = rows.findIndex((r) => r.t && r.t > row.t);
    rows.splice(next === -1 ? rows.length : next, 0, { ...row, type: 'optimizer' });
  }
}

/**
 * Puts each question in the session that asked it, by time. An open one goes to the latest session, the one that
 * is not collapsed. With no session, one holds the questions.
 */
function placeQuestions(sessions, questions) {
  if (questions.length > 0 && sessions.length === 0) {
    sessions.push({ id: 'questions', startedAt: null, provider: null, usd: 0, estimate: false, rows: [] });
  }
  for (const row of questions.map(questionRow)) {
    const at = sessions.findLastIndex((s) => String(s.startedAt ?? '') <= String(row.t));
    const { rows } = sessions[row.answer === null ? sessions.length - 1 : Math.max(0, at)];
    const next = rows.findIndex((r) => r.t && r.t > row.t);
    rows.splice(next === -1 ? rows.length : next, 0, row);
  }
}

/**
 * The feed of the session records of one orchestrator, the oldest first. With `chats` false there are only actions
 * and spend. All but the latest session are `collapsed`; the latest has the `partial` text of its streaming message. `questions` become cards, also with `chats` false: the
 * Inbox shows them too. `optimizer` holds the rows of the optimizer's answers.
 * @param {Record[]} records
 * @param {{ chats?: boolean, filter?: 'all' | 'actions' | 'messages', parent?: number,
 *   questions?: { id: string, key: string, text: string, since: string, deadline?: string | null,
 *     fallback?: string | null, answer?: string | null, options?: string[] }[],
 *   optimizer?: import('./optimizer-row.mjs').OptimizerRow[] }} [options]
 */
export function feedModel(records, { chats = true, filter = 'all', parent, questions = [], optimizer = [] } = {}) {
  const sessions = (records ?? []).map((record, i) => ({
    id: record.sessionId ?? record.startedAt ?? String(i),
    startedAt: record.startedAt ?? null,
    provider: record.provider ?? null,
    usd: record.usd ?? 0,
    estimate: Boolean(record.estimate),
    collapsed: i < records.length - 1,
    // The text of the message that streams now, for the latest session only.
    partial: chats && typeof record.partial === 'string' ? record.partial : '',
    rows: (record.messages ?? [])
      .map((message) => rowOf(message, { parent: parent ?? record.parent, chats }))
      .filter(Boolean),
  }));
  placeOptimizer(sessions, optimizer);
  placeQuestions(sessions, questions);
  const usd = sessions.reduce((sum, s) => sum + s.usd, 0);
  return filterFeed({ sessions, usd }, filter);
}
