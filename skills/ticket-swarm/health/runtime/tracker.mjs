import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PLANNED, STATUSES, configPath, loadConfig } from '../../../update-gh-board/board.mjs';

const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'update-gh-board', 'board.mjs');
const ROLES = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const INIT = `node "${BOARD}" init <owner> <project-number> <owner/repo>`;

const result = (status, detail, fix) => (fix ? { status, detail, fix } : { status, detail });

const SILENT =
  /rate limit|HTTP 5\d\d|unknown owner type|error connecting|dial tcp|no such host|ECONN|ETIMEDOUT|timed out|timeout/iu;

function askGitHub(exec, args) {
  try {
    return { said: JSON.parse(exec('gh', args)) };
  } catch (error) {
    const words = String(error.stderr || error.message || error).trim();
    if (!SILENT.test(words)) {
      throw error;
    }
    return {
      unread: { ...result('skip', `GitHub did not answer, so this was not checked: ${words}`), unread: true },
    };
  }
}

const noConfig = (root) => (existsSync(configPath(root)) ? null : result('skip', 'no board config'));

function ghLogin(_root, { exec }) {
  const text = String(exec('gh', ['auth', 'status']));
  const scopes = /Token scopes:(?<list>.*)/u.exec(text)?.groups.list;
  if (scopes !== undefined && !/'project'/u.test(scopes)) {
    return result('warn', 'the token lacks the project scope', { command: 'gh auth refresh -s project' });
  }
  return result('pass', 'logged in');
}

function missingKeys({ owner, number, repo, projectId, fields = {} }) {
  const keys = Object.entries({ owner, number, repo, projectId }).filter(([, value]) => !value);
  const has = (key, name) => Boolean(fields[key]?.options?.[name]);
  const options = (key, names) =>
    names.filter((name) => !has(key, name)).map((name) => `fields.${key}.options.${name}`);
  return [
    ...keys.map(([key]) => key),
    ...['status', 'planned', 'rounds'].filter((key) => !fields[key]?.id).map((key) => `fields.${key}.id`),
    ...options('status', STATUSES),
    ...options('planned', PLANNED),
  ];
}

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
  const { said, unread } = askGitHub(exec, args);
  if (unread) {
    return unread;
  }
  const ids = new Set(said.fields.map((f) => f.id));
  const gone = Object.entries(cfg.fields)
    .filter(([, field]) => !ids.has(field.id))
    .map(([key]) => key);
  if (gone.length > 0) {
    return result('fail', `the project has no such field: ${gone.join(', ')}`, { command: INIT });
  }
  return result('pass', 'board.json is complete and the project has each field');
}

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
  const { said, unread } = askGitHub(exec, args);
  if (unread) {
    return unread;
  }
  const names = new Set(said.map((label) => label.name.toLowerCase()));
  const wanted = triageLabelsOf(root);
  const missing = wanted.filter((label) => !names.has(label.toLowerCase()));
  if (missing.length === 0) {
    return result('pass', `${wanted.length} triage labels`);
  }
  const command = missing.map((label) => `gh label create "${label}" --repo ${repo}`).join(' && ');
  return { ...result('warn', `missing: ${missing.join(', ')}`, { command }), missing };
}

const check = (id, title, run) => ({ id, group: 'tracker', title, blocking: false, run });

export const trackerChecks = [
  check('gh-login', 'gh signed in', ghLogin),
  check('board-config', 'Board matches board.json', boardConfig),
  check('triage-labels', 'Triage labels', triageLabels),
];
