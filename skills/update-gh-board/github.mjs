// Library for a GitHub Projects board: read an issue with its board item, set fields, close, sync a parent.
// Config: <repo>/docs/agents/board.json. The CLI is board.mjs, which re-exports this module.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tierKey, tierTitle } from './tiers.mjs';

export const STATUSES = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'];
// The Planned model options: the three model tiers (Tier 1 is the cheapest), then the two that are never swarmed.
export const PLANNED = ['Tier 1', 'Tier 2', 'Tier 3', 'Human', 'Parent'];

/** The board name of a planned model: `Tier N` for a tier in any spelling (Haiku, Sonnet and Opus too). */
export const plannedName = (name) => tierTitle(name) ?? name;
const HELD = new Set(['Human', 'Parent']);
const IN_FLIGHT = new Set(['In progress', 'In review']);

/** Real pause: blocks the thread for ms. */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 << 20,
    windowsHide: true,
    ...opts,
  }).trim();
}
const TRANSIENT = /Bad credentials|HTTP 401|HTTP 5\d\d|ECONNRESET|ETIMEDOUT|timed out|Something went wrong/iu;
const RATE_LIMITED = /rate limit/iu;
/** Pauses of a rate-limited call: one a minute for an hour, as GitHub resets its limits within the hour. */
export const RATE_WAIT = { ms: 60_000, tries: 60 };
/** The record of the rate-limit waits of the repo `root`: one JSON line per wait, the newest last. */
const waitsFile = (root) => path.join(root, '.claude', 'swarm', 'gh-waits.jsonl');
const KEPT_WAITS = 100;

/** The recorded rate-limit waits, `{ at, call, ms }`; none with no record. A broken line is left out. */
export function readWaits(root) {
  const file = waitsFile(root);
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return line ? [JSON.parse(line)] : [];
      } catch {
        return [];
      }
    });
}

/** Adds one wait to the record, which keeps the last 100. Never throws: a record must not fail the call. */
export function recordWait(entry, root) {
  try {
    const top = root ?? repoRoot();
    const file = waitsFile(top);
    const kept = [...readWaits(top), entry].slice(-KEPT_WAITS);
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, kept.map((wait) => `${JSON.stringify(wait)}\n`).join(''));
    renameSync(temp, file);
  } catch {
    // The record only feeds the Health view.
  }
}

const callGh = (args) => run('gh', args);

/**
 * gh call; a transient auth or network failure retries up to 5 times with a growing pause. A rate limit waits a
 * minute at a time until it resets, up to an hour, so a run outlives it instead of dying on it.
 * `record` gets each rate-limit wait; by default only a real `gh` call is recorded.
 */
export function gh(args, { call = callGh, wait = pause, record = call === callGh ? recordWait : () => {} } = {}) {
  for (let i = 0, limited = 0; ; i++) {
    try {
      return call(args);
    } catch (error) {
      const text = `${error.stderr ?? ''}${error.message ?? ''}`;
      if (RATE_LIMITED.test(text) && limited < RATE_WAIT.tries) {
        limited++;
        record({ at: Date.now(), call: args.slice(0, 2).join(' '), ms: RATE_WAIT.ms });
        wait(RATE_WAIT.ms);
        continue;
      }
      if (i >= 4 || !TRANSIENT.test(text)) {
        throw error;
      }
      wait(2000 * (i + 1));
    }
  }
}
/** The main checkout's root, also from inside a linked worktree (its config is the live one). */
export const repoRoot = (cwd = process.cwd()) =>
  path.dirname(run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd }));

export function configPath(root = repoRoot()) {
  return path.join(root, 'docs', 'agents', 'board.json');
}
export function loadConfig(root = repoRoot()) {
  const p = configPath(root);
  if (!existsSync(p)) {
    throw new Error(`No board config at ${p}. Run: node board.mjs init <owner> <project-number> <owner/repo>`);
  }
  const cfg = JSON.parse(readFileSync(p, 'utf8'));
  const [o, r] = cfg.repo.split('/');
  return { ...cfg, root, o, r };
}

function pick(list, name, what) {
  const hit = list.find((s) => s.toLowerCase() === String(name).toLowerCase());
  if (!hit) {
    throw new Error(`Unknown ${what} "${name}". Use one of: ${list.join(', ')}`);
  }
  return hit;
}

const VALUES = `fieldValues(first:40){nodes{
  ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{id}}}
  ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2FieldCommon{id}}}}}`;
/** What `sync` needs of a parent and of each child. */
const SYNC_FIELDS = `id number state
  projectItems(first:20){nodes{id project{id} ${VALUES}}}
  blockedBy(first:50){nodes{number state}}`;
const issueQuery = (fields) =>
  `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){${fields}}}}`;
const ISSUE_Q = issueQuery(`${SYNC_FIELDS} title body updatedAt
  labels(first:100){nodes{name}}
  blocking(first:50){nodes{number}}
  subIssues(first:100){nodes{number state}}`);
const SYNC_Q = issueQuery(`${SYNC_FIELDS}
  subIssues(first:100){nodes{${SYNC_FIELDS}}}`);

const valueOf = (node, fid) => node.fieldValues.nodes.find((v) => v.field && v.field.id === fid);

function itemOf(cfg, node) {
  const val = (fid) => valueOf(node, fid);
  return {
    id: node.id,
    status: val(cfg.fields.status.id)?.name ?? null,
    planned: plannedName(val(cfg.fields.planned.id)?.name ?? null),
    rounds: val(cfg.fields.rounds.id)?.number ?? null,
    cost: cfg.fields.cost ? (val(cfg.fields.cost.id)?.number ?? null) : null,
  };
}

/** The issue of a GraphQL node; a part the query did not ask for is empty. */
function issueOf(cfg, is) {
  const node = is.projectItems?.nodes.find((x) => x.project.id === cfg.projectId);
  const blockers = is.blockedBy?.nodes ?? [];
  return {
    n: is.number,
    nodeId: is.id,
    state: is.state,
    title: is.title,
    body: is.body,
    updatedAt: is.updatedAt ?? null,
    labels: (is.labels?.nodes ?? []).map((l) => l.name),
    item: node ? itemOf(cfg, node) : null,
    blockers,
    openBlockers: blockers.filter((b) => b.state === 'OPEN').map((b) => b.number),
    children: is.subIssues?.nodes ?? [],
    blocks: (is.blocking?.nodes ?? []).map((b) => b.number),
  };
}

/** The GraphQL node of issue `n`, read with `query`. */
function readIssue(cfg, n, { query, exec }) {
  const out = exec(['api', 'graphql', '-f', `query=${query}`, '-f', `o=${cfg.o}`, '-f', `r=${cfg.r}`, '-F', `n=${n}`]);
  const is = JSON.parse(out).data.repository.issue;
  if (!is) {
    throw new Error(`Issue #${n} not found in ${cfg.repo}`);
  }
  return is;
}

/** One issue with its board item, blockers and children. */
export function getIssue(cfg, n, exec = gh) {
  return issueOf(cfg, readIssue(cfg, n, { query: ISSUE_Q, exec }));
}

const ALREADY_ON_BOARD = /Content already exists in this project/iu;
const REREADS = 5;

/**
 * The issue with its board item; adds the item when missing. A concurrent add by a
 * GitHub workflow ("Content already exists") is not an error: the issue is re-read.
 */
export function ensureItem(cfg, n, { exec = gh, wait = pause } = {}) {
  let is = getIssue(cfg, n, exec);
  if (is.item) {
    return is;
  }
  try {
    exec([
      'project',
      'item-add',
      String(cfg.number),
      '--owner',
      cfg.owner,
      '--url',
      `https://github.com/${cfg.repo}/issues/${n}`,
    ]);
  } catch (error) {
    const text = `${error.stderr ?? ''}${error.message ?? ''}`;
    if (!ALREADY_ON_BOARD.test(text)) {
      throw error;
    }
  }
  for (let i = 0; ; i++) {
    is = getIssue(cfg, n, exec);
    if (is.item) {
      return is;
    }
    if (i + 1 >= REREADS) {
      throw new Error(`#${n}: item-add did not put it on the board`);
    }
    wait(1000 * (i + 1));
  }
}

/**
 * Writes one field of a board item and gives the value the mutation returns, so no second read is needed.
 * `input` is the GraphQL value, `declare` its variable.
 * The calls are synchronous: the parallel tickets of a runner write one at a time.
 */
function writeField(cfg, { itemId, fieldId, input, declare = '', vars = [], exec }) {
  const query =
    `mutation($projectId:ID!,$itemId:ID!,$fieldId:ID!${declare}){updateProjectV2ItemFieldValue(input:{` +
    `projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{${input}}}){projectV2Item{id ${VALUES}}}}`;
  const ids = [`projectId=${cfg.projectId}`, `itemId=${itemId}`, `fieldId=${fieldId}`, ...vars];
  const out = exec(['api', 'graphql', '-f', `query=${query}`, ...ids.flatMap((id) => ['-f', id])]);
  const node = JSON.parse(out).data.updateProjectV2ItemFieldValue.projectV2Item;
  return valueOf(node, fieldId);
}

/**
 * The option id of `want` in `field`. A board not yet migrated (`board.mjs migrate-tiers`) has a tier under its
 * old model name (`Opus` for `Tier 3`): that option is the one.
 */
function optionId(field, want) {
  const key = tierKey(want);
  const old = key && Object.keys(field.options).find((name) => tierKey(name) === key);
  return field.options[want] ?? (old ? field.options[old] : undefined);
}

/** Writes the single-select field `key` of an issue already read; returns the issue after the write. */
function writeSelect(cfg, is, { key, want, exec }) {
  const field = cfg.fields[key];
  const raw = writeField(cfg, {
    itemId: is.item.id,
    fieldId: field.id,
    input: 'singleSelectOptionId:$optionId',
    declare: ',$optionId:String!',
    vars: [`optionId=${optionId(field, want)}`],
    exec,
  })?.name;
  const got = key === 'planned' ? plannedName(raw ?? null) : raw;
  if (got !== want) {
    throw new Error(`#${is.n}: ${key} write did not stick (read back "${got}")`);
  }
  return { ...is, item: { ...is.item, [key]: got } };
}

/** Set a single-select field and check the written value. Returns the issue after the write. */
export function setSelect(cfg, n, { key, list, name, exec = gh }) {
  const want = pick(list, name, key);
  const is = ensureItem(cfg, n, { exec });
  return is.item[key] === want ? is : writeSelect(cfg, is, { key, want, exec });
}
export const setStatus = (cfg, n, s, { exec } = {}) =>
  setSelect(cfg, n, { key: 'status', list: STATUSES, name: s, exec });
export const setPlanned = (cfg, n, m, { exec } = {}) =>
  setSelect(cfg, n, { key: 'planned', list: PLANNED, name: plannedName(m), exec });

function setNumber(cfg, n, { key, value, exec = gh }) {
  if (!cfg.fields[key]) {
    return;
  }
  if (!Number.isFinite(value)) {
    throw new TypeError(`#${n}: ${key} is not a number`);
  }
  const is = ensureItem(cfg, n, { exec });
  // The number is in the query: `gh api` sends a decimal variable as a string.
  const fieldId = cfg.fields[key].id;
  const got = writeField(cfg, { itemId: is.item.id, fieldId, input: `number:${value}`, exec })?.number;
  if (got !== value) {
    throw new Error(`#${n}: ${key} write did not stick (read back "${got}")`);
  }
}
export const setRounds = (cfg, n, k, { exec } = {}) => setNumber(cfg, n, { key: 'rounds', value: k, exec });
/** Cost in USD, rounded to cents. Accumulated API cost of every agent run on the ticket. */
export const setCost = (cfg, n, usd, { exec } = {}) =>
  setNumber(cfg, n, { key: 'cost', value: Math.round(usd * 100) / 100, exec });

export function comment(cfg, n, body) {
  gh(['issue', 'comment', String(n), '--repo', cfg.repo, '--body', body]);
}

/** Close with a comment, set Rounds, Cost and Done. A null or missing rounds or cost is left as it is. */
export function done(cfg, n, { rounds = null, body = '', cost = null } = {}) {
  const is = getIssue(cfg, n);
  if (is.state === 'OPEN') {
    if (body) {
      comment(cfg, n, body);
    }
    gh(['issue', 'close', String(n), '--repo', cfg.repo]);
  }
  if (rounds !== null) {
    setRounds(cfg, n, rounds);
  }
  if (cost !== null) {
    setCost(cfg, n, cost);
  }
  return setStatus(cfg, n, 'Done');
}

/**
 * Bring a parent's children in line with the rules:
 * closed -> Done; held (Human/Parent) -> Backlog; in flight -> untouched;
 * else Ready when every blocker is closed, Backlog otherwise.
 */
export function sync(cfg, parent, { dry = false, exec = gh } = {}) {
  const read = readIssue(cfg, parent, { query: SYNC_Q, exec });
  const p = issueOf(cfg, read);
  const report = { ready: [], inFlight: [], held: [], blocked: [], done: [], noPlanned: [], moves: [] };
  for (const child of p.children.map((c) => issueOf(cfg, c))) {
    // Only a child with no board item costs more calls: it is added, then read.
    const is = child.item || dry ? child : ensureItem(cfg, child.n, { exec });
    const cur = is.item?.status ?? null;
    const planned = is.item?.planned ?? null;
    let want;
    if (is.state !== 'OPEN') {
      want = 'Done';
      report.done.push(is.n);
    } else if (IN_FLIGHT.has(cur)) {
      report.inFlight.push(is.n);
      continue;
    } else if (HELD.has(planned)) {
      want = 'Backlog';
      report.held.push(is.n);
    } else if (is.openBlockers.length > 0) {
      want = 'Backlog';
      report.blocked.push(`${is.n}<-${is.openBlockers.join('+')}`);
    } else {
      want = 'Ready';
      report.ready.push(is.n);
      if (!planned) {
        report.noPlanned.push(is.n);
      }
    }
    if (cur !== want) {
      report.moves.push(`#${is.n} ${cur ?? '(none)'} -> ${want}`);
      if (!dry) {
        writeSelect(cfg, is, { key: 'status', want, exec });
      }
    }
  }
  moveParent(cfg, p, { report, dry, exec });
  return report;
}

function moveParent(cfg, p, { report, dry, exec }) {
  const want = parentStatus(p, report);
  const cur = p.item?.status ?? null;
  if (want && cur !== want) {
    report.moves.push(`#${p.n} ${cur ?? '(none)'} -> ${want} (parent)`);
    if (!dry) {
      if (p.item) {
        writeSelect(cfg, p, { key: 'status', want, exec });
      } else {
        setStatus(cfg, p.n, want, { exec });
      }
    }
  }
}

/**
 * The parent follows its children: Done once closed, In review once every child is Done (its PR waits on the user),
 * In progress once any child started or finished, else Ready or Backlog by its own blockers.
 */
function parentStatus(p, report) {
  if (p.children.length === 0) {
    return null;
  }
  if (p.state !== 'OPEN') {
    return 'Done';
  }
  if (report.done.length === p.children.length) {
    return 'In review';
  }
  if (report.done.length + report.inFlight.length > 0) {
    return 'In progress';
  }
  return p.openBlockers.length > 0 ? 'Backlog' : 'Ready';
}

/** The history of the archived board items: one JSON line per item, committed so every clone has it. */
export const historyPath = (root) => path.join(root, 'docs', 'agents', 'board-history.jsonl');
const DAY_MS = 24 * 3600e3;
/** The days an item stays on the board after its work finished. */
export const ARCHIVE_DAYS = 14;
const SQUASHED = /Squashed as (?<sha>[0-9a-f]{7,40})\b/u;

const ARCHIVE_Q = `query($id:ID!,$after:String){node(id:$id){... on ProjectV2{items(first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{id ${VALUES}
    content{... on Issue{number title state closedAt repository{nameWithOwner}
      parent{number state closedAt}
      subIssues(first:100){totalCount nodes{state}}
      comments(last:10){nodes{body}}}}}}}}}`;

/** Every item of the project, page by page. */
export function projectItems(cfg, exec = gh) {
  const items = [];
  let after = null;
  do {
    const args = ['api', 'graphql', '-f', `query=${ARCHIVE_Q}`, '-f', `id=${cfg.projectId}`];
    const cursor = after ? ['-f', `after=${after}`] : [];
    const page = JSON.parse(exec([...args, ...cursor])).data.node.items;
    items.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return items;
}

/** The lines of the history file; none when it is missing. A line that is not JSON is skipped. */
export function readHistory(file) {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        // A line archived before tiers names its planned model by the old name (Opus): it reads as its tier.
        const entry = JSON.parse(line);
        return [entry.planned ? { ...entry, planned: plannedName(entry.planned) } : entry];
      } catch {
        return [];
      }
    });
}

/**
 * The time the work of an item finished, or null while it is not: its issue is closed and its parent is closed, or
 * it is a closed parent whose children are all closed.
 */
function finishedAt(content) {
  if (content.state !== 'CLOSED' || !content.closedAt) {
    return null;
  }
  const times = [Date.parse(content.closedAt)];
  if (content.parent) {
    if (content.parent.state !== 'CLOSED' || !content.parent.closedAt) {
      return null;
    }
    times.push(Date.parse(content.parent.closedAt));
  }
  if ((content.subIssues?.nodes ?? []).some((c) => c.state !== 'CLOSED')) {
    return null;
  }
  return Math.max(...times);
}

/** The history line of a board item. */
function lineOf(cfg, node) {
  const { content } = node;
  const item = itemOf(cfg, node);
  const bodies = (content.comments?.nodes ?? []).map((c) => c.body ?? '');
  const sha = bodies.map((b) => SQUASHED.exec(b)?.groups.sha).findLast(Boolean) ?? null;
  return {
    number: content.number,
    title: content.title,
    parent: content.parent?.number ?? null,
    planned: item.planned,
    status: item.status,
    rounds: item.rounds,
    cost: item.cost,
    closedAt: content.closedAt,
    commit: sha,
  };
}

/**
 * Moves the board items of finished work, finished at least `before` days ago, into the history `file`: one line
 * each (none for an item the file holds), then the item leaves the project. The issue stays closed. A failed delete
 * keeps the line and leaves the item for the next run. `dry` reads only.
 */
export function archive(cfg, { dry = false, before = ARCHIVE_DAYS, exec = gh, now = Date.now, file } = {}) {
  const target = file ?? historyPath(cfg.root);
  const items = projectItems(cfg, exec);
  const cutoff = now() - before * DAY_MS;
  const finished = items.filter(({ content }) => {
    if (content?.repository?.nameWithOwner !== cfg.repo) {
      return false;
    }
    const at = finishedAt(content);
    return at !== null && at <= cutoff;
  });
  const lines = finished.map((node) => lineOf(cfg, node));
  const report = { total: items.length, finished: lines, written: [], deleted: [], failed: [] };
  if (dry) {
    return report;
  }
  const held = new Set(readHistory(target).map((line) => line.number));
  const fresh = lines.filter((line) => !held.has(line.number));
  if (fresh.length > 0) {
    mkdirSync(path.dirname(target), { recursive: true });
    const old = existsSync(target) ? readFileSync(target, 'utf8') : '';
    const head = old && !old.endsWith('\n') ? `${old}\n` : old;
    writeFileSync(target, head + fresh.map((line) => `${JSON.stringify(line)}\n`).join(''));
    report.written = fresh.map((line) => line.number);
  }
  for (const [i, node] of finished.entries()) {
    const n = lines[i].number;
    try {
      exec(['project', 'item-delete', String(cfg.number), '--owner', cfg.owner, '--id', node.id]);
      report.deleted.push(n);
    } catch (error) {
      report.failed.push({ n, error: String(error.stderr || error.message || error).trim() });
    }
  }
  return report;
}
