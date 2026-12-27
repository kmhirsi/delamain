import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS, summarize } from '../registry.mjs';
import { runChecks } from '../index.mjs';
import { MAP_PLACEHOLDER } from '../architecture/map-reader.mjs';

const LABELS = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const FIELDS = {
  status: ['Backlog', 'Ready', 'In progress', 'In review', 'Done'],
  planned: ['Tier 3', 'Tier 2', 'Tier 1', 'Human', 'Parent'],
};

const CONFIG = {
  owner: 'acme',
  number: 9,
  repo: 'acme/widget',
  projectId: 'PVT_acme',
  fields: {
    status: {
      id: 'F_status',
      options: Object.fromEntries(FIELDS.status.map((s) => [s, `s-${s}`])),
    },
    planned: {
      id: 'F_planned',
      options: Object.fromEntries(FIELDS.planned.map((s) => [s, `p-${s}`])),
    },
    rounds: { id: 'F_rounds' },
    cost: { id: 'F_cost' },
  },
  swarm: {},
};

const FILES = {
  'CLAUDE.md': '# Widget\n\nShort agent notes. Start with docs/MAP.md.\n',
  'docs/MAP.md': '# Map\n\n- `src/features/alpha`: first.\n- `src/features/beta`: second.\n',
  'src/features/alpha/alpha.md': '# Alpha\n',
  'src/features/beta/beta.md': '# Beta\n',
  'GLOSSARY.md': '# Glossary\n\n**Widget**: a thing.\n',
  'docs/adr/0001-first.md': '# First decision\n',
  'docs/agents/coding-standards.md': '# Coding standards\n',
  'docs/agents/triage-labels.md': `# Triage labels\n\n${LABELS.map((l) => `| \`${l}\` | \`${l}\` |`).join('\n')}\n`,
  '.mcp.json': JSON.stringify({ mcpServers: { search: { command: 'search', args: ['mcp'] } } }),
};

/** A temporary repo. `files` replaces files (null removes one); `config` is the board.json, null for none. */
function repo(t, { files = {}, config = CONFIG } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const board = config ? { 'docs/agents/board.json': JSON.stringify(config) } : {};
  for (const [name, text] of Object.entries({ ...FILES, ...board, ...files })) {
    if (text !== null) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  return root;
}

void test('CHECKS lists each check with the fields of the seam and a unique id', () => {
  assert.ok(CHECKS.length >= 11);
  for (const c of CHECKS) {
    assert.equal(typeof c.id, 'string');
    assert.equal(typeof c.group, 'string');
    assert.equal(typeof c.title, 'string');
    assert.equal(typeof c.blocking, 'boolean');
    assert.equal(typeof c.run, 'function');
  }
  assert.equal(new Set(CHECKS.map((c) => c.id)).size, CHECKS.length);
});

const outcome = (t, id, options = {}) => {
  const check = CHECKS.find((c) => c.id === id);
  assert.ok(check, `a check with the id ${id}`);
  return check.run(repo(t, options), {});
};

const row = (id, status, more = {}) => ({ id, status, blocking: false, ...more });

void test('summarize counts what is set up, and leaves optional and skipped items out', () => {
  const health = summarize([
    row('a', 'pass'),
    row('b', 'warn'),
    row('c', 'fail', { blocking: true }),
    row('d', 'skip'),
    row('e', 'pass', { optional: true }),
    row('f', 'fail', { optional: true }),
  ]);
  assert.deepEqual(
    { done: health.done, total: health.total, left: health.left, blocking: health.blocking },
    { done: 1, total: 3, left: 2, blocking: 1 },
  );
  assert.equal('score' in health, false);
});

void test('summarize leaves the rows of a harness that is not required out of the count', () => {
  const health = summarize([row('a', 'pass'), row('b', 'warn', { extra: true }), row('c', 'pass', { extra: true })]);
  assert.deepEqual({ done: health.done, total: health.total, left: health.left }, { done: 1, total: 1, left: 0 });
});

void test('the groups of the checks are the groups of the Health view', () => {
  const groups = new Set(CHECKS.map((c) => c.group));
  assert.deepEqual([...groups].toSorted(), ['context', 'gates', 'harness', 'swarm', 'tests', 'tracker', 'views']);
  const gone = [
    'ci-main',
    'ci-branch',
    'repo-gates',
    'tests-ran',
    'github-api',
    'plan-usage',
    'board-size',
    'planned-model',
    'other-docs',
  ];
  for (const id of gone) {
    assert.equal(
      CHECKS.some((c) => c.id === id),
      false,
      `${id} is not a setup check`,
    );
  }
});

void test('suppressions is off unless board.json opts in', (t) => {
  assert.equal(outcome(t, 'suppressions').status, 'skip');
  assert.match(outcome(t, 'suppressions').detail, /health\.suppressions/u);
});

void test('the glossary and the decision records are optional', () => {
  for (const id of ['glossary', 'adr', 'accepted-findings', 'models-listed', 'model-check']) {
    const check = CHECKS.find((c) => c.id === id);
    if (check) {
      assert.equal(check.optional, true, id);
    }
  }
});

void test('the files of each view are their own checks, with a prompt to write a missing one', (t) => {
  const views = CHECKS.filter((c) => c.group === 'views');
  assert.deepEqual(
    views.map((c) => [c.id, c.view]),
    [
      ['map-doc', 'architecture'],
      ['accepted-findings', 'architecture'],
      ['stories-doc', 'journeys'],
      ['design-spec', 'ui'],
      ['design-report', 'ui'],
    ],
  );
  const root = repo(t);
  const stories = views.find((c) => c.id === 'stories-doc').run(root, {});
  assert.equal(stories.status, 'fail');
  assert.match(stories.fix.prompt, /docs\/STORIES\.md/u);
  assert.equal(views.find((c) => c.id === 'accepted-findings').run(root, {}).status, 'skip');
  assert.equal(views.find((c) => c.id === 'map-doc').run(root, {}).status, 'pass');
});

void test('a missing CLAUDE.md asks an agent to write it', (t) => {
  const missing = outcome(t, 'claude-md', { files: { 'CLAUDE.md': null } });
  assert.equal(missing.status, 'fail');
  assert.match(missing.fix.prompt, /CLAUDE\.md/u);
  const big = outcome(t, 'claude-md', { files: { 'CLAUDE.md': 'x'.repeat(11 * 1024) } });
  assert.equal(big.status, 'warn');
  assert.match(big.detail, /of 10\.0 KB/u);
});

const notFound = (cmd) => {
  throw Object.assign(new Error(`${cmd} not found`), { code: 'ENOENT' });
};

void test('a harness that is not on this machine is one row that counts for nothing', (t) => {
  const root = repo(t, { config: { ...CONFIG, swarm: { provider: 'claude' } } });
  const exec = notFound;
  const saved = process.env.PATH;
  process.env.PATH = '';
  t.after(() => {
    process.env.PATH = saved;
  });
  const health = runChecks({ root, exec, only: ['harness'] });
  assert.equal(health.harnesses.find((h) => h.id === 'antigravity')?.checked, false);
  const claude = health.harnesses.find((h) => h.id === 'claude');
  assert.equal(claude.required, true);
  assert.equal(claude.checked, true);
  for (const absent of health.harnesses.filter((h) => !h.checked)) {
    assert.equal(absent.required, false);
    const rows = health.checks.filter((c) => c.provider === absent.id);
    assert.deepEqual(
      rows.map((c) => [c.id, c.status, c.optional, c.absent]),
      [['agent-cli', 'skip', true, true]],
    );
  }
  const claudeRows = health.checks.filter((c) => c.provider === 'claude' && !c.optional);
  assert.ok(claudeRows.length >= 3);
  assert.equal(health.total, health.checks.filter((c) => !c.optional && c.status !== 'skip').length);
});

void test('the map that setup wrote does not count as a map', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'health-map-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs'));
  writeFileSync(path.join(root, 'docs', 'MAP.md'), `# Repository Map\n\n## Features\n\n${MAP_PLACEHOLDER}\n`);
  const map = CHECKS.find((c) => c.id === 'map-doc');
  assert.equal(map.run(root, {}).status, 'fail');
});
