// The chat of the Home view: `POST /home/chat` runs one read-only agent turn per message, on the default Provider
// of the repo. The agent knows what Delamain is, the passport of the repo and what the Home view shows now; it
// answers in text, and points at a view through the `show` tool. It can read the repo and it changes nothing.
import { spawn as nodeSpawn } from 'node:child_process';
import path from 'node:path';
import { checkShow, SERVER, TOOL } from '../../mcp/home-mcp.mjs';
import { ID, runTurn, sessionRoute, TurnError, turnText } from '../plan/webui-plan-turn.mjs';
import { passportOf } from './webui-passport.mjs';

/** The longest a turn of the chat may run. */
const TURN_MS = 10 * 60e3;
const MESSAGE_MAX = 20_000;
/** The most lines of the Home view a message brings, and the longest of them. */
const CONTEXT_MAX = 24;
const LINE_MAX = 240;
/** The `show` tool of a turn, as `runTurn` takes it. */
const SHOW = {
  server: SERVER,
  tool: TOOL,
  command: { command: process.execPath, args: [path.join(import.meta.dirname, '../..', 'mcp', 'home-mcp.mjs')] },
};

/** What each view is for, as the agent tells a lost owner. */
export const VIEW_GUIDE = [
  ['inbox', 'Inbox', 'what waits for the owner: questions of agents, permissions, reviews and merges'],
  ['codebase', 'Architecture', 'the map of the code: its parts, their links, code quality and security findings'],
  ['design', 'UX', 'the screens and flows of the product, as the user meets them'],
  ['ui', 'UI', 'the rules of the interface: colour, type, space, components and words'],
  ['plan', 'Planning', 'a talk with a planner that turns an idea into tickets on the board'],
  ['map', 'Execution', 'every feature in progress: its tickets, the agents on them, the pull requests'],
  ['agents', 'Agents', 'the agents of the swarm, the pipeline they run in and their cost'],
  ['health', 'Health', 'whether the repo is ready for agents: docs, checks, tracker and tools'],
  ['insights', 'Insights', 'the numbers: cost, time, rounds and lessons'],
];

/** The passport as lines of the first message. */
function passportLines(passport) {
  const { name, kind, about, targets, madeOf } = passport;
  const made = [
    madeOf.languages.map((l) => `${l.name} ${Math.round(l.share * 100)}%`).join(', '),
    `${madeOf.files} files`,
    madeOf.commits && `${madeOf.commits} commits`,
    madeOf.people && `${madeOf.people} people`,
    madeOf.licence && `licence ${madeOf.licence}`,
  ].filter(Boolean);
  return [
    `Name: ${name}. Kind: ${kind}.`,
    `About: ${about ?? 'the repo has no README paragraph.'}`,
    ...targets.map(
      (row) => `${row.label}: ${row.values.map((v) => `${v.value} (${v.proof}, ${v.source})`).join('; ')}`,
    ),
    `Made of: ${made.join(' · ')}`,
  ];
}

/**
 * The message of one turn. The first turn of a session (`first`) gets what Delamain is, the views, the passport and
 * the rules of the answer; every turn gets what the Home view shows now.
 * @param {{ passport: object, context: string[], message: string, first: boolean }} options
 */
export function homeMessage({ passport, context, message, first }) {
  const now = context.length > 0 ? ['WHAT THE HOME VIEW SHOWS NOW:', ...context.map((line) => `- ${line}`), ''] : [];
  const tail = [...now, 'MESSAGE OF THE OWNER:', message];
  if (!first) {
    return tail.join('\n');
  }
  return [
    'You are the guide on the Home view of Delamain, the first page the owner of this repo sees.',
    'Delamain is a Web UI that builds software with a swarm of agents: the owner plans a feature with a planner,',
    'the tickets go on a board, agents write, test and review each ticket, and the owner reviews and merges.',
    'The owner may be new and lost: answer what they ask about Delamain, about this repo and about what to do next.',
    'You are read-only: you can read the repo, and you change nothing. The views do the work, not you.',
    '',
    'RULES OF AN ANSWER:',
    '- Short and plain: a few sentences, or a short list. One step at a time for a new owner. Use no em dash.',
    `- When a view is the next place to go, call the tool mcp__${SERVER}__${TOOL} for it, at most twice in a turn,`,
    '  and say in the text what the owner does there.',
    '- Say only what you read in the repo or in this message. When you do not know, say so.',
    '',
    'THE VIEWS (the name the owner sees: what it is for):',
    ...VIEW_GUIDE.map(([view, name, what]) => `- ${view} (${name}): ${what}`),
    '',
    'THE PASSPORT OF THIS REPO (ci: tested in CI; declared: a file says it; inferred: a guess from a file):',
    ...passportLines(passport),
    '',
    ...tail,
  ].join('\n');
}

/** The request body with each field checked; throws a refusal for a wrong one. */
function requestOf(body) {
  const { id, message, context = [] } = typeof body === 'object' && body !== null ? body : {};
  if (typeof message !== 'string' || !message.trim() || message.length > MESSAGE_MAX) {
    throw new TurnError(400, `Send a message of at most ${MESSAGE_MAX} characters.`);
  }
  if (id !== undefined && (typeof id !== 'string' || !ID.test(id))) {
    throw new TurnError(400, 'The id is not the id of a session.');
  }
  if (!Array.isArray(context) || context.some((line) => typeof line !== 'string')) {
    throw new TurnError(400, 'The context is a list of lines.');
  }
  const lines = context.slice(0, CONTEXT_MAX).map((line) => line.replaceAll(/\s+/gu, ' ').slice(0, LINE_MAX));
  return { id, message: message.trim(), context: lines };
}

/**
 * One turn of the chat. `id` of the answer is the session, to send with the next message; `shown` are the views the
 * agent pointed at, each with its reason; `cost` is the cost of the turn in dollars. Nothing is written to the repo.
 * @param {{ root: string, spawn?: Function, ms?: number, passport?: (root: string) => Promise<object> }} context
 * @param {{ id?: string, message: string, context?: string[] }} body
 * @returns {Promise<{ id: string | null, reply: string, shown: { view: string, why: string }[], cost: number }>}
 */
export async function homeChat({ root, spawn = nodeSpawn, ms = TURN_MS, passport = passportOf }, body) {
  const { id, message, context } = requestOf(body);
  const first = id === undefined;
  // A later turn has the passport in its session.
  const text = homeMessage({ passport: first ? await passport(root) : null, context, message, first });
  const turn = await runTurn({ root, spawn, ms, tool: SHOW }, id ?? null, text);
  const answer = turnText(turn);
  const shown = turn.rounds
    .filter((raw) => !checkShow(raw).isError)
    .map(({ view, why }) => ({ view, why: why.trim() }));
  return {
    id: turn.sessionId ?? id ?? null,
    reply: answer,
    shown: shown.filter((s, i) => shown.findIndex((other) => other.view === s.view) === i),
    cost: Number(turn.result?.total_cost_usd) || 0,
  };
}

/** The handler of `POST /home/chat`. One turn runs at a time for each session. */
export const homeChatRoute = ({ root, spawn }) => sessionRoute(async (body) => homeChat({ root, spawn }, body));
