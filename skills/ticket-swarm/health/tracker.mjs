// The health checks of the tracker and the board: `gh`, `board.json`, the triage labels and the planned models.
// No `gh` call runs in the repo folder: each names its repo or owner, and a slow call must not hold the folder.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PLANNED, STATUSES, configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { ITEMS_Q } from '../webui/webui-github.mjs';

const BOARD = path.join(import.meta.dirname, '..', '..', 'update-gh-board', 'board.mjs');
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
  const options = (key, names) =>
    names.filter((name) => !fields[key]?.options?.[name]).map((name) => `fields.${key}.options.${name}`);
  return [
    ...keys.map(([key]) => key),
    ...['status', 'planned', 'rounds'].filter((key) => !fields[key]?.id).map((key) => `fields.${key}.id`),
    ...options('status', STATUSES),
    ...options('planned', PLANNED),
  ];
}

function boardConfig(root) {
  if (!existsSync(configPath(root))) {
    return result('fail', 'docs/agents/board.json is missing', { command: INIT });
  }
  const missing = missingKeys(loadConfig(root));
  return missing.length > 0
    ? result('fail', `board.json lacks: ${missing.join(', ')}`, { command: INIT })
    : result('pass', 'board.json is complete');
}

/** The configured fields are the fields of the project. */
function boardFields(root, { exec }) {
  const skip = noConfig(root);
  if (skip) {
    return skip;
  }
  const cfg = loadConfig(root);
  const args = ['project', 'field-list', String(cfg.number), '--owner', cfg.owner, '--format', 'json'];
  const ids = new Set(JSON.parse(exec('gh', args)).fields.map((f) => f.id));
  const gone = Object.entries(cfg.fields ?? {})
    .filter(([, field]) => !ids.has(field.id))
    .map(([key]) => key);
  return gone.length > 0
    ? result('fail', `the project has no such field: ${gone.join(', ')}`, { command: INIT })
    : result('pass', 'the project has each field');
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
    const args = ['api', 'graphql', '-f', `query=${ITEMS_Q}`, '-f', `id=${cfg.projectId}`];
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

const check = (id, title, run) => ({ id, group: 'tracker', title, blocking: false, run });

export const trackerChecks = [
  check('gh-login', 'gh login', ghLogin),
  check('board-config', 'Board config', boardConfig),
  check('board-fields', 'Board fields', boardFields),
  check('triage-labels', 'Triage labels', triageLabels),
  { ...check('planned-model', 'A planned model on each open ticket', plannedModel), blocking: true },
];
