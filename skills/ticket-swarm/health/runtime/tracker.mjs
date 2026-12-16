// The health checks of the tracker and the board: `gh`, `board.json`, the triage labels and the planned models.
// No `gh` call runs in the repo folder: each names its repo or owner, and a slow call must not hold the folder.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ARCHIVE_DAYS,
  PLANNED,
  STATUSES,
  archive,
  configPath,
  loadConfig,
  readWaits,
  tierKey,
} from '../../../update-gh-board/board.mjs';

/** What the planned-model check reads of each item: its single-select values and the issue behind it. */
const PLANNED_Q = `query($id:ID!,$after:String){node(id:$id){... on ProjectV2{items(first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{
    fieldValues(first:30){nodes{
      ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{id}}}}}
    content{... on Issue{number state repository{nameWithOwner} subIssues{totalCount}}}}}}}}`;

const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'update-gh-board', 'board.mjs');
const ROLES = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const INIT = `node "${BOARD}" init <owner> <project-number> <owner/repo>`;

const result = (status, detail, fix) => (fix ? { status, detail, fix } : { status, detail });

const noConfig = (root) => (existsSync(configPath(root)) ? null : result('skip', 'no board config'));

function ghLogin(_root, { exec }) {
  const text = String(exec('gh', ['auth', 'status']));
  const scopes = /Token scopes:(?<list>.*)/u.exec(text)?.groups.list;
  if (scopes !== undefined && !/'project'/u.test(scopes)) {
    return result('warn', 'the token lacks the project scope', { command: 'gh auth refresh -s project' });
  }
  return result('pass', 'logged in');
}

/** The names the board config lacks. */
function missingKeys({ owner, number, repo, projectId, fields = {} }) {
  const keys = Object.entries({ owner, number, repo, projectId }).filter(([, value]) => !value);
  // A board not yet migrated names a tier by its old model name (Opus for Tier 3): that option stands for it.
  const has = (key, name) =>
    Boolean(fields[key]?.options?.[name]) ||
    (key === 'planned' &&
      Boolean(tierKey(name)) &&
      Object.keys(fields.planned?.options ?? {}).some((o) => tierKey(o) === tierKey(name)));
  const options = (key, names) =>
    names.filter((name) => !has(key, name)).map((name) => `fields.${key}.options.${name}`);
  return [
    ...keys.map(([key]) => key),
    ...['status', 'planned', 'rounds'].filter((key) => !fields[key]?.id).map((key) => `fields.${key}.id`),
    ...options('status', STATUSES),
    ...options('planned', PLANNED),
  ];
}

/** `board.json` is complete, and its fields are the fields of the project. */
function boardConfig(root, { exec }) {
  if (!existsSync(configPath(root))) {
    return result('fail', 'docs/agents/board.json is missing', { command: INIT });
  }
  const cfg = loadConfig(root);
  const missing = missingKeys(cfg);
  if (missing.length > 0) {
    return result('fail', `board.json lacks: ${missing.join(', ')}`, { command: INIT });
  }
  const args = ['project', 'field-list', String(cfg.number), '--owner', cfg.owner, '--format', 'json'];
  const ids = new Set(JSON.parse(exec('gh', args)).fields.map((f) => f.id));
  const gone = Object.entries(cfg.fields)
    .filter(([, field]) => !ids.has(field.id))
    .map(([key]) => key);
  if (gone.length > 0) {
    return result('fail', `the project has no such field: ${gone.join(', ')}`, { command: INIT });
  }
  const legacy = Object.keys(cfg.fields.planned.options ?? {}).filter((name) => tierKey(name) && !/^tier/iu.test(name));
  if (legacy.length > 0) {
    const command = `node "${BOARD}" migrate-tiers`;
    return result('warn', `the Planned model field still names models: ${legacy.join(', ')}`, { command });
  }
  return result('pass', 'board.json is complete and the project has each field');
}

/** The label of each triage role: the table of the repo's triage doc, or the role names. */
function triageLabelsOf(root) {
  const file = path.join(root, 'docs', 'agents', 'triage-labels.md');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const rows = [...text.matchAll(/^\|\s*`[^`]+`\s*\|\s*`(?<label>[^`]+)`/gmu)];
  return rows.length > 0 ? rows.map((row) => row.groups.label) : ROLES;
}

function triageLabels(root, { exec }) {
  const skip = noConfig(root);
  if (skip) {
    return skip;
  }
  const { repo } = loadConfig(root);
  const args = ['label', 'list', '--repo', repo, '--limit', '500', '--json', 'name'];
  const names = new Set(JSON.parse(exec('gh', args)).map((label) => label.name.toLowerCase()));
  const wanted = triageLabelsOf(root);
  const missing = wanted.filter((label) => !names.has(label.toLowerCase()));
  if (missing.length === 0) {
    return result('pass', `${wanted.length} triage labels`);
  }
  const command = missing.map((label) => `gh label create "${label}" --repo ${repo}`).join(' && ');
  return result('warn', `missing: ${missing.join(', ')}`, { command });
}

/** Every item of the project, page by page. */
function boardItems(cfg, exec) {
  const items = [];
  let after = null;
  do {
    const args = ['api', 'graphql', '-f', `query=${PLANNED_Q}`, '-f', `id=${cfg.projectId}`];
    const cursor = after ? ['-f', `after=${after}`] : [];
    const page = JSON.parse(exec('gh', [...args, ...cursor])).data.node.items;
    items.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return items;
}

/** A ticket is an open issue of the repo with no children: a parent is not built itself. */
function plannedModel(root, { exec }) {
  const skip = noConfig(root);
  if (skip) {
    return skip;
  }
  const cfg = loadConfig(root);
  const open = boardItems(cfg, exec).filter(
    ({ content }) =>
      content?.repository?.nameWithOwner === cfg.repo && content.state === 'OPEN' && !content.subIssues?.totalCount,
  );
  const unplanned = open
    .filter((i) => !i.fieldValues.nodes.some((v) => v.field?.id === cfg.fields.planned.id && v.name))
    .map((i) => i.content.number)
    .toSorted((a, b) => a - b);
  if (unplanned.length === 0) {
    return result('pass', `${open.length} open tickets, each with a planned model`);
  }
  const detail = `no planned model: ${unplanned.map((n) => `#${n}`).join(', ')}`;
  return result('fail', detail, { command: `node "${BOARD}" planned ${unplanned[0]} <model>` });
}

const MINUTE_MS = 60e3;
const WARN_SHARE = 0.8;
const RECENT_MS = 10 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;
/** The last `rate_limit` read of each `exec`: the budget is of the account, and a read lasts a minute. */
const reads = new WeakMap();

/** The `core` and `graphql` budgets, or the error of the read. At most one `gh` call a minute. */
function rateLimit(exec, at) {
  const last = reads.get(exec);
  if (last && at - last.at < MINUTE_MS) {
    return last;
  }
  let read;
  try {
    const { resources } = JSON.parse(exec('gh', ['api', 'rate_limit']));
    const budgets = ['core', 'graphql'].map((name) => {
      const { limit, used, remaining, reset } = resources[name];
      return { name, limit, used, remaining, reset };
    });
    read = { at, budgets };
  } catch (error) {
    read = {
      at,
      error: String(error.stderr || error.message || error)
        .trim()
        .split('\n')[0],
    };
  }
  reads.set(exec, read);
  return read;
}

/** The local time `HH:MM` of a time in ms. */
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

/** What `gh` has left of its API budgets, and the rate-limit waits of the last hour. */
function githubApi(root, { exec, now = Date.now }) {
  const at = now();
  const { budgets, error } = rateLimit(exec, at);
  if (error !== undefined) {
    return result('skip', `cannot read the GitHub rate limit: ${error}`);
  }
  const recent = readWaits(root).filter((wait) => at - wait.at < HOUR_MS);
  const last = recent.at(-1) ?? null;
  const used = budgets.map((b) => `${b.name} ${b.used} of ${b.limit} used, resets ${clock(b.reset * 1000)}`);
  const waited = last
    ? [`${recent.length} rate-limit waits in the last hour, last ${clock(last.at)} (${last.call})`]
    : [];
  const detail = [...used, ...waited].join(' · ');
  let status = 'pass';
  if (budgets.some((b) => b.remaining <= 0)) {
    status = 'fail';
  } else if (budgets.some((b) => b.used > b.limit * WARN_SHARE) || (last && at - last.at < RECENT_MS)) {
    status = 'warn';
  }
  return { ...result(status, detail), budgets, waits: { count: recent.length, last } };
}

/** The items a project holds at most; a repo sets its own in `health.boardItemLimit` of its board config. */
export const BOARD_ITEM_LIMIT = 1200;

/** The items of the project against its limit, and the finished items `archive` would move. */
function boardSize(root, { exec, now = Date.now }) {
  const skip = noConfig(root);
  if (skip) {
    return skip;
  }
  const cfg = loadConfig(root);
  const limit = cfg.health?.boardItemLimit ?? BOARD_ITEM_LIMIT;
  const { total, finished } = archive(cfg, { dry: true, exec: (args) => exec('gh', args), now });
  const detail = `${total} of ${limit} items, ${finished.length} finished to archive (closed ${ARCHIVE_DAYS}+ days)`;
  const fix = finished.length > 0 ? { command: `node "${BOARD}" archive` } : undefined;
  const status = total > limit * WARN_SHARE ? 'warn' : 'pass';
  return { ...result(status, detail, fix), count: total, limit, archivable: finished.length };
}

const check = (id, title, run) => ({ id, group: 'tracker', title, blocking: false, run });

export const trackerChecks = [
  check('gh-login', 'gh login', ghLogin),
  check('github-api', 'GitHub API', githubApi),
  check('board-config', 'Board config matches the project', boardConfig),
  check('triage-labels', 'Triage labels', triageLabels),
  check('board-size', 'Board size', boardSize),
  { ...check('planned-model', 'A planned model on each open ticket', plannedModel), blocking: true },
];
