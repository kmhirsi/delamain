/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS, runChecks } from './health/index.mjs';
import { snapshot } from './webui-model.mjs';

const STATUSES = new Set(['pass', 'warn', 'fail', 'skip']);
const LABELS = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const FIELDS = {
  status: ['Backlog', 'Ready', 'In progress', 'In review', 'Done'],
  planned: ['Opus', 'Sonnet', 'Haiku', 'Human', 'Parent'],
};

const CONFIG = {
  owner: 'acme',
  number: 9,
  repo: 'acme/widget',
  projectId: 'PVT_acme',
  fields: {
    status: { id: 'F_status', options: Object.fromEntries(FIELDS.status.map((s) => [s, `s-${s}`])) },
    planned: { id: 'F_planned', options: Object.fromEntries(FIELDS.planned.map((s) => [s, `p-${s}`])) },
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

const failure = (message) => Object.assign(new Error(message), { code: 1, status: 1, out: '', stderr: message });

const fieldValues = (issue) => ({
  nodes: [
    { name: 'Ready', field: { id: 'F_status' } },
    ...(issue.planned ? [{ name: issue.planned, field: { id: 'F_planned' } }] : []),
  ],
});

const content = (i) => ({
  number: i.n,
  title: `Ticket ${i.n}`,
  state: 'OPEN',
  repository: { nameWithOwner: CONFIG.repo },
  parent: null,
  subIssues: { totalCount: 0 },
  blockedBy: { nodes: [] },
  labels: { nodes: [] },
});

const FIELD_NAMES = { status: 'Status', planned: 'Planned model', rounds: 'Rounds', cost: 'Cost' };
const BOARD_FIELDS = Object.entries(FIELD_NAMES).map(([key, name]) => ({
  id: CONFIG.fields[key].id,
  name,
  options: Object.entries(CONFIG.fields[key].options ?? {}).map(([option, id]) => ({ id, name: option })),
}));

function graphqlAnswer(issues, labelList) {
  const page = { hasNextPage: false, endCursor: null };
  const items = issues.map((i) => ({ id: `I${i.n}`, content: content(i), fieldValues: fieldValues(i) }));
  const open = issues.map((i) => ({
    ...content(i),
    projectItems: { nodes: [{ project: { id: CONFIG.projectId }, fieldValues: fieldValues(i) }] },
  }));
  return JSON.stringify({
    data: {
      node: { items: { pageInfo: page, nodes: items }, fields: { nodes: BOARD_FIELDS } },
      repository: { issues: { pageInfo: page, nodes: open }, labels: { pageInfo: page, nodes: labelList } },
    },
  });
}

/** The answer of `gh` to the commands a tracker check can use. */
function ghAnswer(line, { issues, labels }) {
  const labelList = labels.map((name) => ({ name }));
  if (/\bauth\b/u.test(line)) {
    return "github.com\n  Logged in to github.com account dev\n  Token scopes: 'project', 'read:org', 'repo'\n";
  }
  if (/\blabel\b|\/labels/u.test(line)) {
    return JSON.stringify(labelList);
  }
  if (line.includes('field-list')) {
    return JSON.stringify({ fields: BOARD_FIELDS, totalCount: BOARD_FIELDS.length });
  }
  if (line.includes('item-list')) {
    const items = issues.map((i) => ({
      id: `I${i.n}`,
      content: { number: i.n, type: 'Issue', title: `Ticket ${i.n}`, repository: CONFIG.repo },
      status: 'Ready',
      ...(i.planned ? { 'planned model': i.planned } : {}),
    }));
    return JSON.stringify({ items, totalCount: items.length });
  }
  if (line.includes('graphql')) {
    return graphqlAnswer(issues, labelList);
  }
  if (/\bissue list\b/u.test(line)) {
    return JSON.stringify(issues.map((i) => ({ number: i.n, title: `Ticket ${i.n}`, state: 'OPEN', labels: [] })));
  }
  if (line.includes('project view')) {
    return JSON.stringify({ id: CONFIG.projectId, number: CONFIG.number });
  }
  return '{}';
}

const PLANNED_ISSUES = [
  { n: 11, planned: 'Sonnet' },
  { n: 12, planned: 'Haiku' },
];

/** A fake `exec`. `custom-ok` and `custom-bad` in a command are the custom checks of a test. */
function fakeExec({ issues = PLANNED_ISSUES, labels = LABELS, loggedOut = false } = {}) {
  return (command, args) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    if (line.includes('custom-bad')) {
      throw failure('custom-bad exited with 1');
    }
    if (line.includes('custom-ok')) {
      return 'fine\n';
    }
    if (/\bgh(?:\.exe)?\b/u.test(line)) {
      if (loggedOut) {
        throw failure('You are not logged into any GitHub hosts. Run gh auth login');
      }
      return ghAnswer(line, { issues, labels });
    }
    return '';
  };
}

const run = (root, world) => runChecks({ root, exec: fakeExec(world) });

/** The checks whose id or title matches `pattern`; at least one. */
function find(result, pattern) {
  const hits = result.checks.filter((c) => pattern.test(`${c.id} ${c.title}`));
  assert.ok(hits.length > 0, `no check matches ${pattern}: ${result.checks.map((c) => c.id).join(', ')}`);
  return hits;
}

const CONTEXT = {
  'CLAUDE.md': /claude/iu,
  'map doc': /\bmap\b/iu,
  glossary: /glossary/iu,
  ADRs: /(?:^|\W)ADRs?\b/iu,
  'doc sizes': /doc[\w -]*size|size[\w -]*doc/iu,
  'coding standards': /standard/iu,
  'MCP config': /mcp/iu,
};
const TRACKER = {
  'gh login': /login|auth/iu,
  board: /board|field/iu,
  'triage labels': /label/iu,
  'planned model': /planned/iu,
};

const assertAll = (result, pattern, want) => {
  for (const c of find(result, pattern)) {
    assert.equal(c.status, want, `${c.id}: ${c.detail}`);
  }
};
const assertFlagged = (result, pattern) => {
  const hits = find(result, pattern);
  assert.ok(
    hits.some((c) => c.status === 'warn' || c.status === 'fail'),
    hits.map((c) => `${c.id}=${c.status}: ${c.detail}`).join('; '),
  );
};
const blockingFails = (result) => result.checks.filter((c) => c.blocking && c.status === 'fail').length;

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

void test('each result has a status, a detail, a score and the blocking count', (t) => {
  const result = run(repo(t));
  for (const c of result.checks) {
    assert.ok(STATUSES.has(c.status), `${c.id}: ${c.status}`);
    assert.equal(typeof c.detail, 'string', c.id);
    assert.equal(typeof c.group, 'string', c.id);
    assert.equal(typeof c.title, 'string', c.id);
    assert.equal(typeof c.blocking, 'boolean', c.id);
  }
  assert.ok(Number.isFinite(result.score) && result.score >= 0 && result.score <= 100, `score ${result.score}`);
  assert.equal(result.blocking, blockingFails(result));
});

for (const [name, pattern] of Object.entries({ ...CONTEXT, ...TRACKER })) {
  void test(`a ready repo passes: ${name}`, (t) => {
    assertAll(run(repo(t)), pattern, 'pass');
  });
}

void test('context and tracker checks are in two groups', (t) => {
  const result = run(repo(t));
  const groups = (set) => new Set(Object.values(set).flatMap((p) => find(result, p).map((c) => c.group)));
  const context = groups(CONTEXT);
  const tracker = groups(TRACKER);
  assert.equal(context.size, 1);
  assert.equal(tracker.size, 1);
  assert.notDeepEqual(context, tracker);
});

const BIG = `# Big\n\n${'A line of agent notes that fills the file.\n'.repeat(2000)}`;
/** Flag the check `check` of a repo with `files` changed. */
const flags = (when, check, files) => {
  void test(`warn or fail when ${when}`, (t) => {
    assertFlagged(run(repo(t, { files })), CONTEXT[check]);
  });
};
flags('CLAUDE.md is missing', 'CLAUDE.md', { 'CLAUDE.md': null });
flags('CLAUDE.md is over its size budget', 'CLAUDE.md', { 'CLAUDE.md': BIG });
flags('the map doc is missing', 'map doc', { 'docs/MAP.md': null });
flags('the map doc leaves out a feature folder', 'map doc', { 'src/features/gamma/gamma.md': '# Gamma\n' });
flags('the glossary is missing', 'glossary', { 'GLOSSARY.md': null });
flags('there are no ADRs', 'ADRs', { 'docs/adr/0001-first.md': null });
flags('a doc is over the size budget', 'doc sizes', { 'docs/huge.md': BIG });
flags('the coding standards doc is missing', 'coding standards', { 'docs/agents/coding-standards.md': null });
flags('.mcp.json is not valid', 'MCP config', { '.mcp.json': '{ "mcpServers": ' });

void test('a doc over the size budget is named in the detail', (t) => {
  const result = run(repo(t, { files: { 'docs/huge.md': BIG } }));
  const text = find(result, CONTEXT['doc sizes']).map((c) => c.detail);
  assert.match(text.join(' '), /huge\.md/u);
});

const runDocSizes = (root) => {
  const result = runChecks({ root, only: ['doc-size', 'doc-sizes'] });
  const [check] = find(result, CONTEXT['doc sizes']);
  return check;
};

void test('a doc over 20 KB listed in health.docSizeIgnore does not warn in doc-sizes', (t) => {
  const root = repo(t, {
    files: { 'docs/huge.md': BIG },
    config: { ...CONFIG, health: { docSizeIgnore: ['docs/huge.md'] } },
  });
  const check = runDocSizes(root);
  assert.equal(check.status, 'pass', check.detail);
  assert.doesNotMatch(check.detail, /huge\.md/u);
});

void test('a doc over 20 KB not listed in health.docSizeIgnore still warns and names it', (t) => {
  const root = repo(t, {
    files: { 'docs/ignored.md': BIG, 'docs/unlisted.md': BIG },
    config: { ...CONFIG, health: { docSizeIgnore: ['docs/ignored.md'] } },
  });
  const check = runDocSizes(root);
  assert.equal(check.status, 'warn', check.detail);
  assert.match(check.detail, /unlisted\.md/u);
  assert.doesNotMatch(check.detail, /ignored\.md/u);
});

void test('doc-sizes behaves as before when board.json is missing', (t) => {
  const clean = runDocSizes(repo(t, { config: null }));
  assert.equal(clean.status, 'pass', clean.detail);

  const oversized = runDocSizes(repo(t, { files: { 'docs/huge.md': BIG }, config: null }));
  assert.equal(oversized.status, 'warn', oversized.detail);
  assert.match(oversized.detail, /huge\.md/u);
});

void test('doc-sizes behaves as before when board.json has no health.docSizeIgnore', (t) => {
  const withoutHealth = runDocSizes(repo(t, { files: { 'docs/huge.md': BIG }, config: CONFIG }));
  assert.equal(withoutHealth.status, 'warn', withoutHealth.detail);
  assert.match(withoutHealth.detail, /huge\.md/u);

  const withoutIgnore = runDocSizes(repo(t, { files: { 'docs/huge.md': BIG }, config: { ...CONFIG, health: {} } }));
  assert.equal(withoutIgnore.status, 'warn', withoutIgnore.detail);
  assert.match(withoutIgnore.detail, /huge\.md/u);

  const clean = runDocSizes(repo(t, { config: { ...CONFIG, health: {} } }));
  assert.equal(clean.status, 'pass', clean.detail);
});

void test('gh that is not logged in fails the login check', (t) => {
  const result = run(repo(t), { loggedOut: true });
  assert.ok(find(result, TRACKER['gh login']).some((c) => c.status === 'fail'));
});

void test('a missing board config is flagged', (t) => {
  assertFlagged(run(repo(t, { config: null })), TRACKER.board);
});

void test('a board config without the planned model field is flagged', (t) => {
  const { planned: _planned, ...fields } = CONFIG.fields;
  assertFlagged(run(repo(t, { config: { ...CONFIG, fields } })), TRACKER.board);
});

void test('a missing triage label is flagged', (t) => {
  assertFlagged(run(repo(t), { labels: LABELS.slice(0, 2) }), TRACKER['triage labels']);
});

void test('an open ticket with no planned model is a blocking fail that names it', (t) => {
  const root = repo(t);
  const ready = run(root);
  const result = run(root, { issues: [...PLANNED_ISSUES, { n: 4711, planned: null }] });
  const failed = find(result, TRACKER['planned model']).filter((c) => c.status === 'fail');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].blocking, true);
  assert.match(failed[0].detail, /4711/u);
  assert.equal(result.blocking, ready.blocking + 1);
  assert.equal(result.blocking, blockingFails(result));
  assert.ok(result.score < ready.score, `${result.score} < ${ready.score}`);
});

void test('a check that throws is a fail with the message, and the other checks still run', (t) => {
  const root = repo(t);
  const [first] = CHECKS;
  const original = first.run;
  t.after(() => {
    first.run = original;
  });
  first.run = () => {
    throw new Error('boom-335');
  };
  const result = run(root);
  const hit = result.checks.find((c) => c.id === first.id);
  assert.equal(hit.status, 'fail');
  assert.match(hit.detail, /boom-335/u);
  assert.ok(result.checks.length >= CHECKS.length);
});

void test('the custom checks of the config run in their own group', (t) => {
  const health = [
    { id: 'acme-ok', title: 'Acme ok', command: 'custom-ok', blocking: false },
    { id: 'acme-gate', title: 'Acme gate', command: 'custom-bad --gate', blocking: true },
    { id: 'acme-note', title: 'Acme note', command: 'custom-bad --note', blocking: false },
  ];
  const result = run(repo(t, { config: { ...CONFIG, swarm: { health } } }));
  const byId = new Map(result.checks.map((c) => [c.id, c]));
  const mine = health.map((h) => byId.get(h.id));
  for (const [i, c] of mine.entries()) {
    assert.ok(c, `${health[i].id} did not run`);
    assert.equal(c.title, health[i].title);
    assert.equal(c.blocking, health[i].blocking);
  }
  assert.deepEqual(
    mine.map((c) => c.status),
    ['pass', 'fail', 'fail'],
  );
  const own = new Set(mine.map((c) => c.group));
  assert.equal(own.size, 1);
  assert.ok(CHECKS.every((c) => !own.has(c.group)));
  assert.equal(result.blocking, blockingFails(result));
  assert.ok(result.blocking >= 1);
});

void test('no check names this repo', (t) => {
  const result = run(repo(t), { labels: [], issues: [{ n: 11, planned: null }] });
  // The fix commands hold the path of the skill, which is in the folder of this repo.
  const text = JSON.stringify(result.checks.map(({ fix: _fix, ...check }) => check));
  assert.doesNotMatch(text, /pipeline-city|kodawari/iu);
});

void test('the view model holds the health score and the blocking count', (t) => {
  const root = repo(t);
  const health = run(root, { issues: [{ n: 11, planned: null }] });
  const view = snapshot(root, new Date('2026-11-20T12:00:00.000Z'), { health, pidAlive: () => false });
  assert.equal(view.health.score, health.score);
  assert.equal(view.health.blocking, health.blocking);
  assert.equal(view.health.checks.length, health.checks.length);
});

const rootGuideCheck = (root) => {
  const result = runChecks({ root, only: 'context' });
  const hit = result.checks.find((c) => c.id === 'claude-md' || /claude|gemini|guide/iu.test(`${c.id} ${c.title}`));
  assert.ok(hit, `no root agent guide check in context: ${result.checks.map((c) => c.id).join(', ')}`);
  return hit;
};

void test('gemini provider passes root agent guide check when GEMINI.md is under 10 KB without CLAUDE.md', (t) => {
  const root = repo(t, {
    config: { ...CONFIG, swarm: { provider: 'gemini' } },
    files: { 'CLAUDE.md': null, 'GEMINI.md': '# Widget\n\nShort Gemini agent guide.\n' },
  });
  const check = rootGuideCheck(root);
  assert.equal(check.status, 'pass', check.detail);
});

void test('gemini provider warns on root agent guide check when GEMINI.md is over 10 KB without CLAUDE.md', (t) => {
  const root = repo(t, {
    config: { ...CONFIG, swarm: { provider: 'gemini' } },
    files: { 'CLAUDE.md': null, 'GEMINI.md': BIG },
  });
  const check = rootGuideCheck(root);
  assert.equal(check.status, 'warn', check.detail);
  if (check.fix?.open) {
    assert.equal(check.fix.open, 'GEMINI.md');
  }
});

void test('gemini provider accepts CLAUDE.md when GEMINI.md is missing and reports CLAUDE.md', (t) => {
  const root = repo(t, {
    config: { ...CONFIG, swarm: { provider: 'gemini' } },
  });
  const check = rootGuideCheck(root);
  assert.equal(check.status, 'pass', check.detail);
  assert.match(check.detail, /CLAUDE\.md/u);
});

void test('gemini provider fails root agent guide check when neither GEMINI.md nor CLAUDE.md exists', (t) => {
  const root = repo(t, {
    config: { ...CONFIG, swarm: { provider: 'gemini' } },
    files: { 'CLAUDE.md': null },
  });
  const check = rootGuideCheck(root);
  assert.equal(check.status, 'fail', check.detail);
});

void test('default claude provider checks CLAUDE.md in context and ignores GEMINI.md when CLAUDE.md is missing', (t) => {
  const okRoot = repo(t);
  assert.equal(rootGuideCheck(okRoot).status, 'pass');

  const bigRoot = repo(t, { files: { 'CLAUDE.md': BIG } });
  assert.equal(rootGuideCheck(bigRoot).status, 'warn');

  const missingRoot = repo(t, { files: { 'CLAUDE.md': null, 'GEMINI.md': '# Widget\n' } });
  assert.equal(rootGuideCheck(missingRoot).status, 'fail');
});
