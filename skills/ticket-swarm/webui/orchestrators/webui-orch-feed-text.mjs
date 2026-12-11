// The text helpers of an orchestrator feed: the ticket that a tool call names, whether it only reads, and what it did
// with no transcript text. Pure: the server and the page use them.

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
