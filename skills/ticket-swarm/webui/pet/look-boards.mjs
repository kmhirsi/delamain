import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const LISTED = 20;
const FINDINGS = 5;
const TEXT_MAX = 160;

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'seen', 'boards.json');
const list = (value) => (Array.isArray(value) ? value : []);
const short = (value) => {
  const text = String(value ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
};

const ticketRow = ({ n, title, status, state, planned, blockedBy, rounds, cost, step, history }) => ({
  n,
  title: short(title),
  status: status ?? state ?? null,
  planned: planned ?? null,
  blockedBy: list(blockedBy),
  rounds: rounds ?? 0,
  cost: cost ?? 0,
  step: step ?? null,
  findings: list(list(history).at(-1)?.findings)
    .slice(0, FINDINGS)
    .map((one) => short(typeof one === 'string' ? one : (one?.text ?? one?.title ?? one?.what))),
});

export function writeSeen(root, boards) {
  const rows = list(boards)
    .filter((board) => board?.parent)
    .map(({ parent, children }) => ({ parent: ticketRow(parent), children: list(children).map(ticketRow) }));
  const text = `${JSON.stringify(rows)}\n`;
  const file = fileOf(root);
  try {
    if (readFileSync(file, 'utf8') === text) {
      return;
    }
  } catch {}
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export function readSeen(root) {
  try {
    return list(JSON.parse(readFileSync(fileOf(root), 'utf8')));
  } catch {
    return [];
  }
}

const named = ({ n, title }) => `#${n} ${title}`;
const stateOf = ({ status, step }) => [status ?? 'state not known', step].filter(Boolean).join(', ');

function ticketLines(ticket, { parent, children }) {
  const waits = ticket.blockedBy.map((n) => {
    const other = children.find((one) => one.n === n);
    return other ? `${named(other)} (${stateOf(other)})` : `#${n}`;
  });
  return [
    `${named(ticket)}, a ticket of ${named(parent)}.`,
    `State: ${stateOf(ticket)}. Rounds: ${ticket.rounds}. Cost: $${Number(ticket.cost).toFixed(2)}.${ticket.planned ? ` Planned model: ${ticket.planned}.` : ''}`,
    `Waits for: ${waits.length > 0 ? waits.join(', ') : 'no other ticket'}.`,
    ticket.findings.length > 0 && `Findings of its last round:\n${ticket.findings.map((one) => `- ${one}`).join('\n')}`,
    `Its full text is on GitHub: gh issue view ${ticket.n}`,
  ];
}

const featureLines = ({ parent, children }) => [
  `${named(parent)}, a feature with ${children.length} ticket${children.length === 1 ? '' : 's'}. State: ${stateOf(parent)}.`,
  ...children.slice(0, LISTED).map((one) => `- ${named(one)}: ${stateOf(one)}`),
  children.length > LISTED && `- and ${children.length - LISTED} more`,
];

export function findTicket(boards, about) {
  const n = Number(/^#?(?<n>\d{1,9})$/u.exec(about.trim())?.groups.n);
  if (!n) {
    return { ok: false, text: 'On the Execution view, give "about" as the number of a ticket, such as "#412".' };
  }
  for (const board of boards) {
    const { parent, children } = board;
    const ticket = children.find((one) => one.n === n);
    if (parent.n === n || ticket) {
      const [trail, lines] = ticket
        ? [['Execution', named(parent)], ticketLines(ticket, board)]
        : [['Execution'], featureLines(board)];
      return {
        ok: true,
        place: {
          view: 'map',
          name: `#${n}`,
          trail,
          hash: ticket ? `#feature/${parent.n}?sel=${n}` : `#feature/${n}`,
          file: null,
        },
        text: lines.filter(Boolean).join('\n'),
      };
    }
  }
  return {
    ok: false,
    text: `#${n} is not an open ticket of the Execution view. Read it with: gh issue view ${n}`,
  };
}
