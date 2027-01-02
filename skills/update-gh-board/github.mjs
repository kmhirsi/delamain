import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readMark, refuseSharedText } from './private-mark.mjs';
import { tierTitle } from './tiers.mjs';

export const STATUSES = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'];
export const PLANNED = ['Tier 1', 'Tier 2', 'Tier 3', 'Human', 'Parent'];

export const plannedName = (name) => tierTitle(name) ?? name;
export const statusName = (name) => STATUSES.find((s) => s.toLowerCase() === name?.toLowerCase()) ?? name;
const HELD = new Set(['Human', 'Parent']);
const IN_FLIGHT = new Set(['In progress', 'In review']);

const waitJobs = new Set();
const WAIT_STEP_MS = 1000;

export function whileWaiting(job) {
  waitJobs.add(job);
  return () => waitJobs.delete(job);
}

const block = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function holdFor(ms, sleep = block) {
  for (let left = ms; left > 0; left -= WAIT_STEP_MS) {
    sleep(Math.min(left, WAIT_STEP_MS));
    for (const job of waitJobs) {
      job();
    }
  }
}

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
export const RATE_WAIT = { ms: 60_000, tries: 60 };
const waitsFile = (root) => path.join(root, '.claude', 'swarm', 'gh-waits.jsonl');
const KEPT_WAITS = 100;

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

export function recordWait(entry, root) {
  try {
    const top = root ?? repoRoot();
    const file = waitsFile(top);
    const kept = [...readWaits(top), entry].slice(-KEPT_WAITS);
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, kept.map((wait) => `${JSON.stringify(wait)}\n`).join(''));
    renameSync(temp, file);
  } catch {}
}

const callGh = (args) => run('gh', args);

export function gh(args, options = {}) {
  const {
    root = process.cwd(),
    call = callGh,
    wait = holdFor,
    record = call === callGh ? recordWait : () => {},
    approved = false,
  } = options;
  refuseSharedText(root, args, { approved });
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

const QUOTA_Q = '{rateLimit{remaining resetAt}}';

export function graphqlQuota(exec = callGh) {
  try {
    const { remaining, resetAt } = JSON.parse(exec(['api', 'graphql', '-f', `query=${QUOTA_Q}`])).data.rateLimit;
    return { remaining, resetAt: Date.parse(resetAt) };
  } catch {
    return null;
  }
}

export const repoRoot = (cwd = process.cwd()) =>
  path.dirname(run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd }));

export function configPath(root = repoRoot()) {
  return path.join(root, 'docs', 'agents', 'board.json');
}
export function loadConfig(root = repoRoot()) {
  const p = configPath(root);
  if (!existsSync(p)) {
    throw new Error(`No board config at ${p}. Run: delamain board init <owner> <project-number> <owner/repo>`);
  }
  const cfg = JSON.parse(readFileSync(p, 'utf8'));
  const [o, r] = cfg.repo.split('/');
  const shared = readMark(root)?.sharedRepo;
  return { ...cfg, ...(shared && !cfg.codeRepo && { codeRepo: shared }), root, o, r };
}

export const codeRepo = (cfg) => cfg.codeRepo ?? cfg.repo;

const ticketRepo = (cfg) => cfg.repo;

export function repoFlag(root, which = ticketRepo) {
  if (existsSync(configPath(root))) {
    return ['--repo', which(loadConfig(root))];
  }
  const mark = readMark(root);
  if (!mark) {
    return [];
  }
  if (which === codeRepo && mark.sharedRepo) {
    return ['--repo', mark.sharedRepo];
  }
  throw new Error(`Private mode, and no board config at ${configPath(root)}: no ticket repo to name.`);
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
const syncFields = (boards) => `id number state
  projectItems(first:${boards}){nodes{id project{id} ${VALUES}}}
  blockedBy(first:50){nodes{number state}}`;
const SYNC_FIELDS = syncFields(20);
const CHILD_FIELDS = syncFields(5);
const issueQuery = (fields) =>
  `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){${fields}}}}`;
const ISSUE_Q = issueQuery(`${SYNC_FIELDS} title body updatedAt
  labels(first:100){nodes{name}}
  blocking(first:50){nodes{number}}
  subIssues(first:100){nodes{number state}}`);
const SYNC_Q = issueQuery(`${SYNC_FIELDS}
  subIssues(first:100){nodes{${CHILD_FIELDS}}}`);
const FAMILY_Q = issueQuery(`${SYNC_FIELDS} title body
  subIssues(first:100){nodes{${CHILD_FIELDS} title body}}`);

const valueOf = (node, fid) => node.fieldValues.nodes.find((v) => v.field && v.field.id === fid);

function itemOf(cfg, node) {
  const val = (fid) => valueOf(node, fid);
  return {
    id: node.id,
    status: statusName(val(cfg.fields.status.id)?.name ?? null),
    planned: plannedName(val(cfg.fields.planned.id)?.name ?? null),
    rounds: val(cfg.fields.rounds.id)?.number ?? null,
    cost: cfg.fields.cost ? (val(cfg.fields.cost.id)?.number ?? null) : null,
  };
}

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

function readIssue(cfg, n, { query, exec }) {
  const out = exec(['api', 'graphql', '-f', `query=${query}`, '-f', `o=${cfg.o}`, '-f', `r=${cfg.r}`, '-F', `n=${n}`]);
  const is = JSON.parse(out).data.repository.issue;
  if (!is) {
    throw new Error(`Issue #${n} not found in ${cfg.repo}`);
  }
  return is;
}

export function getIssue(cfg, n, exec = gh) {
  return issueOf(cfg, readIssue(cfg, n, { query: ISSUE_Q, exec }));
}

export function getFamily(cfg, n, exec = gh) {
  const parent = issueOf(cfg, readIssue(cfg, n, { query: FAMILY_Q, exec }));
  return { parent, children: parent.children.map((c) => issueOf(cfg, c)) };
}

const ALREADY_ON_BOARD = /Content already exists in this project/iu;
const REREADS = 5;

export function ensureItem(cfg, n, { exec = gh, wait = holdFor } = {}) {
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

function writeField(cfg, { itemId, fieldId, input, declare = '', vars = [], exec }) {
  const query =
    `mutation($projectId:ID!,$itemId:ID!,$fieldId:ID!${declare}){updateProjectV2ItemFieldValue(input:{` +
    `projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{${input}}}){projectV2Item{id ${VALUES}}}}`;
  const ids = [`projectId=${cfg.projectId}`, `itemId=${itemId}`, `fieldId=${fieldId}`, ...vars];
  const out = exec(['api', 'graphql', '-f', `query=${query}`, ...ids.flatMap((id) => ['-f', id])]);
  const node = JSON.parse(out).data.updateProjectV2ItemFieldValue.projectV2Item;
  return valueOf(node, fieldId);
}

function optionId(field, want) {
  return field.options[want];
}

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
  const got = key === 'planned' ? plannedName(raw ?? null) : statusName(raw);
  if (got !== want) {
    throw new Error(`#${is.n}: ${key} write did not stick (read back "${got}")`);
  }
  return { ...is, item: { ...is.item, [key]: got } };
}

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
  const fieldId = cfg.fields[key].id;
  const got = writeField(cfg, { itemId: is.item.id, fieldId, input: `number:${value}`, exec })?.number;
  if (got !== value) {
    throw new Error(`#${n}: ${key} write did not stick (read back "${got}")`);
  }
}
export const setRounds = (cfg, n, k, { exec } = {}) => setNumber(cfg, n, { key: 'rounds', value: k, exec });
export const setCost = (cfg, n, usd, { exec } = {}) =>
  setNumber(cfg, n, { key: 'cost', value: Math.round(usd * 100) / 100, exec });

export function comment(cfg, n, body) {
  gh(['issue', 'comment', String(n), '--repo', cfg.repo, '--body', body], { root: cfg.root });
}

export function done(cfg, n, { rounds = null, body = '', cost = null } = {}) {
  const is = getIssue(cfg, n);
  if (is.state === 'OPEN') {
    if (body) {
      comment(cfg, n, body);
    }
    gh(['issue', 'close', String(n), '--repo', cfg.repo], { root: cfg.root });
  }
  if (rounds !== null) {
    setRounds(cfg, n, rounds);
  }
  if (cost !== null) {
    setCost(cfg, n, cost);
  }
  return setStatus(cfg, n, 'Done');
}

export function childrenPlanned(cfg, parent, { exec = gh } = {}) {
  const read = readIssue(cfg, parent, { query: SYNC_Q, exec });
  return issueOf(cfg, read).children.map((child) => {
    const is = issueOf(cfg, child);
    return { n: is.n, state: is.state, planned: is.item?.planned ?? null };
  });
}

export function sync(cfg, parent, { dry = false, exec = gh } = {}) {
  const read = readIssue(cfg, parent, { query: SYNC_Q, exec });
  const p = issueOf(cfg, read);
  const report = { ready: [], inFlight: [], held: [], blocked: [], done: [], noPlanned: [], human: [], moves: [] };
  for (const child of p.children.map((c) => issueOf(cfg, c))) {
    const is = child.item || dry ? child : ensureItem(cfg, child.n, { exec });
    const cur = is.item?.status ?? null;
    const planned = is.item?.planned ?? null;
    if (is.state === 'OPEN' && planned === 'Human') {
      report.human.push(is.n);
    }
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

export const historyPath = (root) => path.join(root, 'docs', 'agents', 'board-history.jsonl');
const DAY_MS = 24 * 3600e3;
export const ARCHIVE_DAYS = 14;
const SQUASHED = /Squashed as (?<sha>[0-9a-f]{7,40})\b/u;

const ARCHIVE_Q = `query($id:ID!,$after:String){node(id:$id){... on ProjectV2{items(first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{id ${VALUES}
    content{... on Issue{number title state closedAt repository{nameWithOwner}
      parent{number state closedAt}
      subIssues(first:100){totalCount nodes{state}}
      comments(last:10){nodes{body}}}}}}}}}`;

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

export function readHistory(file) {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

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
