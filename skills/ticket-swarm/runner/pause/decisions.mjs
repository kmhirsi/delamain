import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { listFiles, readJson, readText } from '../files.mjs';
import { logLines } from '../run-files/runlog.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { TIERS, tierTitle } from '../ladder/ladder.mjs';

export const DEFAULT_TIMEOUT_MIN = 30;

const ID = /^[\w-]+$/u;

export const askDir = (dir) => path.join(dir, 'ask');
export const requestFile = (dir, id) => path.join(askDir(dir), `${id}.json`);
export const answerFile = (dir, id) => path.join(askDir(dir), `${id}.answer.json`);

export const takenFile = (dir, id) => path.join(askDir(dir), `${id}.taken`);
export const deliveredFile = (dir, id) => path.join(askDir(dir), `${id}.delivered`);

const POLL_MS = 500;

export function interactiveSession(env = process.env) {
  const entry = env.CLAUDE_CODE_ENTRYPOINT ?? '';
  return !env.SWARM_HEADLESS && entry !== '' && !entry.startsWith('sdk');
}

export function createRequest(dir, fields) {
  mkdirSync(askDir(dir), { recursive: true });
  const id = `${fields.source}-${Date.now()}-${randomBytes(3).toString('hex')}`;
  writeFileSync(requestFile(dir, id), JSON.stringify({ ...fields, since: new Date().toISOString() }, null, 2));
  return id;
}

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

export function writeAnswer(dir, id, label) {
  if (!ID.test(id)) {
    throw new Error(`Bad decision id "${id}".`);
  }
  mkdirSync(askDir(dir), { recursive: true });
  const file = answerFile(dir, id);
  writeFileSync(`${file}.tmp`, JSON.stringify({ label, t: new Date().toISOString() }));
  renameSync(`${file}.tmp`, file);
}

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
  return TIERS.map((m) => {
    return option(tierTitle(m), ['board.mjs', 'planned', String(ticket), m]);
  });
}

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
    ...TIERS.map((m) => option(`Retry on ${tierTitle(m)}`, [...retry, '--model', m])),
    option('Hold'),
  ];
}

function blockedOptions({ key, ticket, repo }) {
  const edit = repo ? [{ label: 'Edit ticket', action: { url: `https://github.com/${repo}/issues/${ticket}` } }] : [];
  return [...edit, option('Retry', ['retry', key, String(ticket)]), option('Hold')];
}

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

const CLEARS = /^(?:round \d+|resuming |retry taken|DONE |passed review|closed outside)/u;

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

const reader = (cache) => cache ?? { text: readText, json: readJson };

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

export function stampTime(t, now) {
  const [hours, minutes] = t.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  if (at > now) {
    at.setDate(at.getDate() - 1);
  }
  return at.toISOString();
}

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
  return cache.parsed(configPath(root), repoLoaders.get(root));
}

const repoLoaders = new Map();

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

function requested(dir, id, now, read = reader()) {
  const request = read.json(requestFile(dir, id));
  if (!request || typeof request.text !== 'string') {
    return null;
  }
  const { source = 'ask', key, ticket = null, text, options = [], since, timeoutMin = DEFAULT_TIMEOUT_MIN } = request;
  const ends = timeoutMin === null ? Infinity : Date.parse(since) + timeoutMin * 60e3;
  if (now.getTime() >= ends) {
    return null;
  }
  const labels = request.interactive ? [] : options;
  const deadline = typeof request.default === 'string' && Number.isFinite(ends) ? new Date(ends).toISOString() : null;
  const lands = (label) =>
    Number.isInteger(ticket) && Array.isArray(request.landing) && request.landing.includes(label);
  const adds = (label) => {
    if (label === 'Always allow' && request.rule) {
      return [['allow', request.rule]];
    }
    return lands(label) ? [['automerge', String(ticket), '--detach', '--answer', label]] : [];
  };
  const choices = labels.map((label) => option(label, ...adds(label)));
  const fallback = deadline ? { fallback: request.default } : {};
  return { id, source, key, ticket, text, options: choices, since, deadline, ...fallback };
}

export function answeredIds(dir) {
  const files = listFiles(askDir(dir)).filter((f) => f.endsWith('.answer.json'));
  return new Set(files.map((f) => f.slice(0, -'.answer.json'.length)));
}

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

function logDecisions(dir, { requests, answered }, lines, now, read = reader()) {
  return [...runnerDecisions(dir, lines, now, read), ...requests]
    .filter((d) => !answered.has(d.id))
    .toSorted((a, b) => String(a.since).localeCompare(String(b.since)));
}

export function openDecisions(dir, lines, now) {
  return logDecisions(dir, openRequests(dir, now), logLines(lines.join('\n')), now);
}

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
