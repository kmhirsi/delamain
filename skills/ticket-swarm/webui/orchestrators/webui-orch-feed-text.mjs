const SWARM = /(?:swarm\.mjs["']?|\bdelamain\s+swarm)\s+/u.source;
const BOARD = /(?:board\.mjs["']?|\bdelamain\s+board)\s+/u.source;
const VERBS = '(?:retry|debug|hold|release|unhold|split|model|answer|stop)';

const SWARM_TICKET = new RegExp(String.raw`${SWARM}${VERBS}\s+(?:p?\d+\s+)?(\d+)\b`, 'u');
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
const SAFE_PROGRAMS = new Set(['delamain', 'swarm.mjs', 'board.mjs', 'gh', 'git']);

const commandOf = (tool) => (typeof tool?.input?.command === 'string' ? tool.input.command : '');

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

const CHANGES = [
  new RegExp(String.raw`${SWARM}${VERBS}\b`, 'u'),
  /\bgh\s+issue\s+(?:edit|comment|close|reopen|create|delete)\b/u,
  new RegExp(String.raw`${BOARD}(?!list\b|show\b|get\b|view\b|json\b|issue\b)[a-z]`, 'u'),
];
const WRITERS = new Set(['Edit', 'Write']);

export const isRead = (message) =>
  !WRITERS.has(message.tool?.name) && !CHANGES.some((pattern) => pattern.test(commandOf(message.tool)));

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

export function actionText(message) {
  const name = message.tool?.name ?? '';
  const command = commandOf(message.tool);
  if (command) {
    return `${name} ${commandSummary(command)}`.trim();
  }
  return message.tool?.input ? name : message.text || name;
}
