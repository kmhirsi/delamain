// The decisions that wait for the owner: stops of a runner, questions of an orchestrator and permission
// prompts. A request is `<dir>/ask/<id>.json`; its answer is `<dir>/ask/<id>.answer.json`. `dir` is
// `.claude/swarm/`.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { listFiles, readJson, readText } from '../files.mjs';
import { logLines } from '../run-files/runlog.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { MODELS } from '../ladder/ladder.mjs';

/** @typedef {{ run?: string[][], url?: string }} Action */
/**
 * @typedef {{ id: string, source: 'runner' | 'ask' | 'permission', key: string, ticket: number | null,
 *   text: string, options: { label: string, action: Action }[], since: string, deadline?: string | null,
 *   fallback?: string }} Decision
 */

export const DEFAULT_TIMEOUT_MIN = 30;

const ID = /^[\w-]+$/u;

export const askDir = (dir) => path.join(dir, 'ask');
export const requestFile = (dir, id) => path.join(askDir(dir), `${id}.json`);
export const answerFile = (dir, id) => path.join(askDir(dir), `${id}.answer.json`);

export const takenFile = (dir, id) => path.join(askDir(dir), `${id}.taken`);
export const deliveredFile = (dir, id) => path.join(askDir(dir), `${id}.delivered`);

const POLL_MS = 500;

/**
 * True for a session that a person watches: Claude Code names its entry point, and `-p` runs are `sdk-*`.
 * The Web UI marks the orchestrators it starts.
 */
export function interactiveSession(env = process.env) {
  const entry = env.CLAUDE_CODE_ENTRYPOINT ?? '';
  return !env.SWARM_HEADLESS && entry !== '' && !entry.startsWith('sdk');
}

/** Write a request for the Web UI. Returns its id. */
export function createRequest(dir, fields) {
  mkdirSync(askDir(dir), { recursive: true });
  const id = `${fields.source}-${Date.now()}-${randomBytes(3).toString('hex')}`;
  writeFileSync(requestFile(dir, id), JSON.stringify({ ...fields, since: new Date().toISOString() }, null, 2));
  return id;
}

/**
 * Wait for the answer of request `id`. When its time ends, `fallback` becomes the answer and goes to the
 * action log of run `key`; the Web UI logs the answers it writes. A `timeoutMin` of `Infinity` never ends; an
 * aborted `signal` stops the wait with null and no answer.
 */
export async function waitForAnswer(dir, { id, key, timeoutMin, fallback, signal }) {
  const end = Date.now() + timeoutMin * 60e3;
  for await (const _ of loopWhile()) {
    const answer = readJson(answerFile(dir, id));
    if (typeof answer?.label === 'string') {
      return answer.label;
    }
    if (signal?.aborted) {
      return null;
    }
    if (Date.now() >= end) {
      break;
    }
    const left = Math.max(10, end - Date.now());
    await sleep(Math.min(POLL_MS, left));
  }
  writeAnswer(dir, id, fallback);
  const line = { t: new Date().toISOString(), action: 'answer', id, label: fallback, timedOut: true };
  appendFileSync(path.join(dir, `${key}.actions.jsonl`), `${JSON.stringify(line)}\n`);
  return fallback;
}

/** Write the answer `label` of decision `id`; the one who asked reads it. */
export function writeAnswer(dir, id, label) {
  if (!ID.test(id)) {
    throw new Error(`Bad decision id "${id}".`);
  }
  mkdirSync(askDir(dir), { recursive: true });
  const file = answerFile(dir, id);
  // A rename is atomic: the reader never sees half an answer.
  writeFileSync(`${file}.tmp`, JSON.stringify({ label, t: new Date().toISOString() }));
  renameSync(`${file}.tmp`, file);
}

/** The permission rule for what a `NEED permission` line asks for: a rule, a quoted command, or the command. */
export function permissionRule(asked) {
  const rule =
    /(?:Bash|PowerShell|Read|Edit|Write|WebFetch|WebSearch)\([^()]*(?:\([^()]*\))?[^()]*\)|mcp__[\w-]+/u.exec(asked);
  if (rule) {
    return rule[0];
  }
  const quoted = /`(?<command>[^`]+)`/u.exec(asked)?.groups.command;
  const command = (quoted ?? asked.split(/\s+(?:\(|--\s|—|–|-\s|because\b)|:\s|;\s|\.\s|,\s/u)[0]).trim();
  return command ? `Bash(${command.replace(/\.$/u, '')})` : null;
}

const option = (label, ...run) => ({ label, action: { run } });

function plannedOptions({ ticket }) {
  return MODELS.map((m) => {
    const name = `${m[0].toUpperCase()}${m.slice(1)}`;
    return option(name, ['board.mjs', 'planned', String(ticket), name]);
  });
}

/** One option for each unit name, and `default`, which removes the `Unit:` line of the ticket. */
export function unitOptions({ ticket, units }) {
  const names = Array.isArray(units) ? units : Object.keys(units ?? {});
  return [...names.filter((name) => name !== 'default'), 'default'].map((name) =>
    option(name, ['unit', String(ticket), name]),
  );
}

function permissionOptions({ key, ticket, text }) {
  const need = text
    .replace(/^NEED permission:\s*/u, '')
    .replace(/\s*\(add a rule to swarm\.allow[^)]*\)$/u, '')
    .replace(/^\S+ needs permission:\s*/u, '');
  const rule = permissionRule(need);
  const allow = rule ? [option('Always allow', ['allow', rule], ['retry', key, String(ticket)])] : [];
  return [...allow, option('Deny')];
}

function exhaustedOptions({ key, ticket }) {
  const retry = ['retry', key, String(ticket)];
  return [
    option('Retry', retry),
    ...MODELS.map((m) => option(`Retry on ${m}`, [...retry, '--model', m])),
    option('Hold'),
  ];
}

function blockedOptions({ key, ticket, repo }) {
  const edit = repo ? [{ label: 'Edit ticket', action: { url: `https://github.com/${repo}/issues/${ticket}` } }] : [];
  return [...edit, option('Retry', ['retry', key, String(ticket)]), option('Hold')];
}

/** A blocked review: run it again, or leave the ticket stopped. */
function reviewBlockedOptions({ key, ticket }) {
  return [option('retry review', ['retry', key, String(ticket)]), option('stop')];
}

const RUNNER = [
  ['planned', /^NEED planned model/u, plannedOptions],
  ['permission', /^NEED permission/u, permissionOptions],
  ['unit', /^NEED unit /u, unitOptions],
  ['review', /^NEED blocked /u, reviewBlockedOptions],
  ['exhausted', /^STOP exhausted/u, exhaustedOptions],
  ['blocked', /^STOP blocked/u, blockedOptions],
];

/** Lines after which an earlier NEED or STOP of the same ticket needs nobody. */
const CLEARS = /^(?:round \d+|resuming |retry taken|DONE |passed review|closed outside)/u;

/** The open NEED or STOP line of each ticket, with the number of such lines of its kind. */
function openLines(lines) {
  const open = new Map();
  const seen = new Map();
  for (const l of lines.filter((x) => x.ticket !== null)) {
    const found = RUNNER.find(([, re]) => re.test(l.text));
    if (found) {
      const [kind, , options] = found;
      const count = (seen.get(`${l.ticket}-${kind}`) ?? 0) + 1;
      seen.set(`${l.ticket}-${kind}`, count);
      open.set(l.ticket, { ...l, kind, options, count });
    } else if (CLEARS.test(l.text) || l.text.startsWith('STOP ')) {
      open.delete(l.ticket);
    }
  }
  return [...open.values()];
}

const hasTicket = (dir, file, n) => Boolean(readJson(path.join(dir, file))?.tickets?.[n]);

/** The reads of files: through `cache` when there is one. */
const reader = (cache) => cache ?? { text: readText, json: readJson };

/** The run key of the log `lines`: the log file that holds them, a state with the ticket, or the START line. */
function runKey({ dir, lines, read }, { ticket, t, text }) {
  const files = listFiles(dir);
  const line = `${t} #${ticket}`;
  const logs = files.filter((f) => f.endsWith('.log'));
  const log = logs.find((f) => {
    const content = read.text(path.join(dir, f));
    return content.includes(line) && content.includes(text);
  });
  if (log) {
    return log.slice(0, -'.log'.length);
  }
  const state = files.find((f) => /^(?:p\d+(?:-catchup)?|t\d+(?:-\d+)*)\.json$/u.test(f) && hasTicket(dir, f, ticket));
  if (state) {
    return state.slice(0, -'.json'.length);
  }
  const start = lines.findLast((l) => l.text.startsWith('START '))?.text ?? '';
  const parent = /^START parent #(?<n>\d+)/u.exec(start)?.groups.n;
  const only = /^START tickets (?<list>(?:#\d+ )+)/u.exec(start)?.groups.list.match(/\d+/gu);
  if (parent) {
    return `p${parent}`;
  }
  return only ? `t${only.join('-')}` : null;
}

/** The time of the stamp `HH:MM`: the last such time up to `now`. */
export function stampTime(t, now) {
  const [hours, minutes] = t.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  if (at > now) {
    at.setDate(at.getDate() - 1);
  }
  return at.toISOString();
}

/** `owner/name` of the repo of the swarm folder `dir`; null with no board config. */
export function repoOf(dir, cache = undefined) {
  const root = path.resolve(dir, '..', '..');
  const load = () => {
    try {
      return loadConfig(root).repo ?? null;
    } catch {
      return null;
    }
  };
  if (!cache) {
    return load();
  }
  if (!repoLoaders.has(root)) {
    repoLoaders.set(root, load);
  }
  // An unchanged `board.json` is only stat'ed; a missing one is loaded again.
  return cache.parsed(configPath(root), repoLoaders.get(root));
}

const repoLoaders = new Map();

/** The decision of one open line; null when its ticket is finished or its run is unknown. */
function runnerDecision(context, line) {
  const { dir, now, repo } = context;
  const { ticket, kind, count, t, text } = line;
  const key = runKey(context, line);
  const state = key ? readJson(path.join(dir, `${key}.json`)) : null;
  const phase = state?.tickets?.[ticket]?.phase;
  if (!key || phase === 'done' || phase === 'closed') {
    return null;
  }
  const id = `${key}-${ticket}-${kind}-${t.replace(':', '')}-${count}`;
  const units = Object.keys(state?.pipeline?.profiles ?? {});
  const options = line.options({ key, ticket, text, repo, units });
  return { id, source: 'runner', key, ticket, text, options, since: stampTime(t, now) };
}

function runnerDecisions(dir, lines, now, read = reader()) {
  const context = { dir, lines, now, repo: repoOf(dir, read.parsed ? read : undefined), read };
  return openLines(lines)
    .map((line) => runnerDecision(context, line))
    .filter(Boolean);
}

/** The decision of request file `<id>.json`; null when it is no request or its time ran out. */
function requested(dir, id, now, read = reader()) {
  const request = read.json(requestFile(dir, id));
  if (!request || typeof request.text !== 'string') {
    return null;
  }
  const { source = 'ask', key, ticket = null, text, options = [], since, timeoutMin = DEFAULT_TIMEOUT_MIN } = request;
  // A chat's question has no timeout (`timeoutMin` null): it stays open until the owner answers.
  const ends = timeoutMin === null ? Infinity : Date.parse(since) + timeoutMin * 60e3;
  if (now.getTime() >= ends) {
    return null;
  }
  // An interactive session cannot be answered from the Web UI: it has no buttons.
  const labels = request.interactive ? [] : options;
  // The default answer applies at `deadline`; a request with no default has none.
  const deadline = typeof request.default === 'string' && Number.isFinite(ends) ? new Date(ends).toISOString() : null;
  // "Always allow" of a permission prompt adds its rule before the answer is written.
  const adds = (label) => (label === 'Always allow' && request.rule ? [['allow', request.rule]] : []);
  const choices = labels.map((label) => option(label, ...adds(label)));
  const fallback = deadline ? { fallback: request.default } : {};
  return { id, source, key, ticket, text, options: choices, since, deadline, ...fallback };
}

/** The ids that have an answer file in `<dir>/ask/`. */
export function answeredIds(dir) {
  const files = listFiles(askDir(dir)).filter((f) => f.endsWith('.answer.json'));
  return new Set(files.map((f) => f.slice(0, -'.answer.json'.length)));
}

/**
 * The ask part of the decisions: the open requests in `<dir>/ask/` and the ids that have an answer.
 * Each file of `ask/` is read once.
 * @param {string} dir `.claude/swarm/`
 * @param {Date} now
 * @param {import('../run-files/file-cache.mjs').FileCache} [cache] reads unchanged request files from memory
 * @returns {{ requests: Decision[], answered: Set<string> }}
 */
export function openRequests(dir, now, cache) {
  const files = listFiles(askDir(dir));
  const answered = new Set(
    files.filter((f) => f.endsWith('.answer.json')).map((f) => f.slice(0, -'.answer.json'.length)),
  );
  const requests = files
    .filter((f) => f.endsWith('.json') && !f.endsWith('.answer.json'))
    .map((f) => requested(dir, f.slice(0, -'.json'.length), now, reader(cache)))
    .filter(Boolean);
  return { requests, answered };
}

/** The open decisions of one run's parsed log lines, given the ask part of `dir`. The oldest comes first. */
function logDecisions(dir, { requests, answered }, lines, now, read = reader()) {
  return [...runnerDecisions(dir, lines, now, read), ...requests]
    .filter((d) => !answered.has(d.id))
    .toSorted((a, b) => String(a.since).localeCompare(String(b.since)));
}

/**
 * The open decisions: those of the log lines of one run, and every open request in `<dir>/ask/`.
 * The oldest comes first.
 * @param {string} dir `.claude/swarm/`
 * @param {string[]} lines
 * @param {Date} now
 * @returns {Decision[]}
 */
export function openDecisions(dir, lines, now) {
  return logDecisions(dir, openRequests(dir, now), logLines(lines.join('\n')), now);
}

/**
 * The open decisions of every run in `dir`. A stop of a `closed` issue needs nobody. With a `cache`, an unchanged
 * log or request file is only stat'ed.
 * @param {string} dir
 * @param {Date} now
 * @param {Set<number>} [closed]
 * @param {import('../run-files/file-cache.mjs').FileCache} [cache]
 */
export function allDecisions(dir, now, closed = new Set(), cache = undefined) {
  const read = reader(cache);
  const logs = listFiles(dir).filter((f) => f.endsWith('.log'));
  const ask = openRequests(dir, now, cache);
  const parse = (f) => (cache ? cache.parsed(path.join(dir, f), logLines) : logLines(readText(path.join(dir, f))));
  const lists = [[], ...logs.map(parse)];
  const found = new Map(lists.flatMap((lines) => logDecisions(dir, ask, lines, now, read)).map((d) => [d.id, d]));
  return [...found.values()]
    .filter((d) => d.source !== 'runner' || !closed.has(d.ticket))
    .toSorted((a, b) => String(a.since).localeCompare(String(b.since)));
}
