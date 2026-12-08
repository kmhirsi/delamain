import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS, runChecks } from './index.mjs';
import { trackerChecks } from './tracker.mjs';
import { snapshot } from '../webui/webui-model.mjs';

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
  options: Object.entries(CONFIG.fields[key].options ?? {}).map(([option, id]) => ({
    id,
    name: option,
  })),
}));

function graphqlAnswer(issues, labelList) {
  const page = { hasNextPage: false, endCursor: null };
  const items = issues.map((i) => ({
    id: `I${i.n}`,
    content: content(i),
    fieldValues: fieldValues(i),
  }));
  const open = issues.map((i) => ({
    ...content(i),
    projectItems: { nodes: [{ project: { id: CONFIG.projectId }, fieldValues: fieldValues(i) }] },
  }));
  return JSON.stringify({
    data: {
      node: { items: { pageInfo: page, nodes: items }, fields: { nodes: BOARD_FIELDS } },
      repository: {
        issues: { pageInfo: page, nodes: open },
        labels: { pageInfo: page, nodes: labelList },
      },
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
  if (line.includes('rate_limit')) {
    const left = { limit: 5000, used: 10, remaining: 4990, reset: Math.floor(Date.now() / 1000) + 1800 };
    return JSON.stringify({ resources: { core: left, graphql: left } });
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

const MCP = { 'MCP config': /mcp/iu };

for (const [name, pattern] of Object.entries({ ...CONTEXT, ...MCP, ...TRACKER })) {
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
flags('the map doc leaves out a feature folder', 'map doc', {
  'src/features/gamma/gamma.md': '# Gamma\n',
});
flags('the glossary is missing', 'glossary', { 'GLOSSARY.md': null });
flags('there are no ADRs', 'ADRs', { 'docs/adr/0001-first.md': null });
void test('warn or fail when .mcp.json is not valid', (t) => {
  assertFlagged(run(repo(t, { files: { '.mcp.json': '{ "mcpServers": ' } })), MCP['MCP config']);
});

const rowOf = (result, id) => result.checks.find((c) => c.id === id);

/** The `other-docs` row; undefined when no large doc is left over. */
const otherDocs = (root) => rowOf(runChecks({ root, exec: fakeExec() }), 'other-docs');

const assertQuiet = (check) => assert.ok(!check || check.status === 'pass' || check.status === 'skip', check?.detail);

const assertNames = (check, name) => {
  assert.ok(check, 'there is no other-docs row');
  assert.equal(check.status, 'warn', check.detail);
  assert.ok(check.detail.includes(name), check.detail);
};

void test('a large doc that no row covers warns in the other-docs row, by name', (t) => {
  assertNames(otherDocs(repo(t, { files: { 'docs/huge.md': BIG } })), 'huge.md');
});

void test('a doc over 20 KB listed in health.docSizeIgnore does not warn in other-docs', (t) => {
  const config = { ...CONFIG, health: { docSizeIgnore: ['docs/huge.md'] } };
  assertQuiet(otherDocs(repo(t, { files: { 'docs/huge.md': BIG }, config })));
});

void test('a doc over 20 KB not listed in health.docSizeIgnore still warns and names it', (t) => {
  const config = { ...CONFIG, health: { docSizeIgnore: ['docs/ignored.md'] } };
  const check = otherDocs(repo(t, { files: { 'docs/ignored.md': BIG, 'docs/unlisted.md': BIG }, config }));
  assertNames(check, 'unlisted.md');
  assert.doesNotMatch(check.detail, /ignored\.md/u);
});

void test('other-docs works with no board.json and with no health.docSizeIgnore', (t) => {
  for (const config of [null, CONFIG, { ...CONFIG, health: {} }]) {
    assertQuiet(otherDocs(repo(t, { config })));
    assertNames(otherDocs(repo(t, { files: { 'docs/huge.md': BIG }, config })), 'huge.md');
  }
});

const SIZE_OF_BUDGET = /\d+(?:\.\d+)? KB of \d+(?:\.\d+)? KB/u;
const DOC_ROWS = {
  'claude-md': 'CLAUDE.md',
  'map-doc': 'docs/MAP.md',
  glossary: 'GLOSSARY.md',
  adr: 'docs/adr/0001-first.md',
};

void test('each per-doc row shows its size against its budget', (t) => {
  const result = run(repo(t));
  for (const id of Object.keys(DOC_ROWS)) {
    const check = rowOf(result, id);
    assert.equal(check.status, 'pass', `${id}: ${check.detail}`);
    assert.match(check.detail, SIZE_OF_BUDGET, id);
  }
});

for (const [id, file] of Object.entries(DOC_ROWS)) {
  void test(`the ${id} row warns over budget, and other-docs does not repeat its doc`, (t) => {
    // The big map doc still names each feature folder, so only its size is wrong.
    const result = run(repo(t, { files: { [file]: `${BIG}\nalpha beta\n` } }));
    const check = rowOf(result, id);
    assert.equal(check.status, 'warn', check.detail);
    assert.match(check.detail, SIZE_OF_BUDGET);
    assertQuiet(rowOf(result, 'other-docs'));
  });
}

const REMOVED = new Set(['main-sync', 'working-tree', 'board-fields', 'doc-size', 'leftovers', 'disk-space']);

void test('no check is in group git or has a removed id', (t) => {
  const result = run(repo(t, { files: { 'docs/huge.md': BIG } }));
  for (const c of [...CHECKS, ...result.checks]) {
    assert.notEqual(c.group, 'git', c.id);
    assert.ok(!REMOVED.has(c.id), c.id);
  }
});

void test('mcp-config is in the search group', (t) => {
  assert.equal(rowOf(run(repo(t)), 'mcp-config').group, 'search');
});

void test('board-config is one check with the merged title', (t) => {
  const check = rowOf(run(repo(t)), 'board-config');
  assert.equal(check.title, 'Board config matches the project');
  assert.equal(check.status, 'pass', check.detail);
});

void test('board-config fails when a configured field is not in the project', (t) => {
  const fields = { ...CONFIG.fields, cost: { id: 'F_gone' } };
  const check = rowOf(run(repo(t, { config: { ...CONFIG, fields } })), 'board-config');
  assert.equal(check.status, 'fail', check.detail);
  assert.match(check.detail, /cost/u);
});

const GB = 1024 ** 3;
/** A fake `statfs` with `gb` GB free. */
const freeDisk = (gb) => () => ({ bsize: 4096, bavail: Math.round((gb * GB) / 4096) });

/** The checks of `root` on a disk with `gb` GB free, and the Warnings list of the view model. */
function onDisk(root, gb) {
  const health = runChecks({ root, exec: fakeExec(), statfs: freeDisk(gb) });
  const view = snapshot(root, new Date('2026-11-20T12:00:00.000Z'), {
    health,
    pidAlive: () => false,
  });
  const disk = view.warnings.filter((w) => /disk/iu.test(`${w.id} ${w.text}`));
  return { health, disk };
}

/** True when a warning says that it blocks Start. */
const blocksStart = (warning) => Object.entries(warning).some(([key, value]) => /block/iu.test(key) && value === true);

void test('under 2 GB free the warnings hold a disk entry that blocks Start, outside the score', (t) => {
  const root = repo(t);
  const roomy = onDisk(root, 100);
  const full = onDisk(root, 1);
  assert.deepEqual(roomy.disk, []);
  assert.equal(full.disk.length, 1, JSON.stringify(full.disk));
  assert.ok(blocksStart(full.disk[0]), JSON.stringify(full.disk[0]));
  assert.match(full.disk[0].text, /GB/u);
  assert.equal(full.health.score, roomy.health.score);
  assert.equal(full.health.blocking, roomy.health.blocking);
  assert.deepEqual(
    full.health.checks.map((c) => c.id),
    roomy.health.checks.map((c) => c.id),
  );
});

void test('2 GB or more free does not block Start', (t) => {
  const { disk } = onDisk(repo(t), 5);
  assert.ok(!disk.some((w) => blocksStart(w)), JSON.stringify(disk));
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

const DEMO_DEFINITION = '.claude/agents/swarm-demonstrator.md';
const withDemo = (demonstrator) => ({ ...CONFIG, swarm: { ...CONFIG.swarm, demonstrator } });

void test('demonstrator on with no swarm-demonstrator definition fails its definition row', (t) => {
  const result = run(repo(t, { config: withDemo(true) }), { issues: [{ n: 11, planned: null }] });
  const [row] = find(result, /demonstrator-definition/iu);
  assert.equal(row.status, 'fail', `${row.id}: ${row.detail}`);
});

void test('demonstrator on with the swarm-demonstrator definition does not fail its health row', (t) => {
  const root = repo(t, { config: withDemo(true), files: { [DEMO_DEFINITION]: '# swarm-demonstrator\n' } });
  const result = run(root, { issues: [{ n: 11, planned: null }] });
  for (const c of find(result, /demonstrat/iu)) {
    assert.notEqual(c.status, 'fail', `${c.id}: ${c.detail}`);
  }
});

void test('demonstrator off, with no definition, does not fail the demonstrator rows', (t) => {
  const result = run(repo(t, { config: withDemo(false) }), { issues: [{ n: 11, planned: null }] });
  for (const c of find(result, /demonstrator-/iu)) {
    assert.notEqual(c.status, 'fail', `${c.id}: ${c.detail}`);
    assert.equal(c.status, 'skip', `${c.id}: ${c.detail}`);
  }
});

void test('a missing demonstrator key reads as on, so the definition row fails with no definition', (t) => {
  const result = run(repo(t, { config: CONFIG }), { issues: [{ n: 11, planned: null }] });
  const [row] = find(result, /demonstrator-definition/iu);
  assert.equal(row.status, 'fail', `${row.id}: ${row.detail}`);
});

/** Point every Chrome location that comes from the environment at a missing path, until the test ends. */
function hideChrome(t, root) {
  const missing = path.join(root, 'no-chrome');
  for (const name of ['CHROME_PATH', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA']) {
    const old = process.env[name];
    t.after(() => {
      if (old === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = old;
      }
    });
    process.env[name] = missing;
  }
}

/** Chrome at a fixed system path, which the environment cannot hide (macOS and Linux). */
const SYSTEM_CHROME =
  process.platform !== 'win32' &&
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
  ].some((file) => existsSync(file));

void test('demonstrator on warns when playwright-core does not resolve and there is no Chrome', (t) => {
  const root = repo(t, { config: withDemo(true), files: { [DEMO_DEFINITION]: '# swarm-demonstrator\n' } });
  hideChrome(t, root);
  const result = run(root, { issues: [{ n: 11, planned: null }] });
  const [row] = find(result, /demonstrator-browser/iu);
  assert.equal(row.status, 'warn', `${row.id}: ${row.detail}`);
  assert.match(row.detail, /playwright/iu);
  if (!SYSTEM_CHROME) {
    assert.match(row.detail, /chrome/iu);
  }
});

void test('the view model holds the health score and the blocking count', (t) => {
  const root = repo(t);
  const health = run(root, { issues: [{ n: 11, planned: null }] });
  const view = snapshot(root, new Date('2026-11-20T12:00:00.000Z'), {
    health,
    pidAlive: () => false,
  });
  assert.equal(view.health.score, health.score);
  assert.equal(view.health.blocking, health.blocking);
  assert.equal(view.health.checks.length, health.checks.length);
});

const rootGuideCheck = (root) => {
  const result = runChecks({ root, only: 'context' });
  const hit = result.checks.find((c) => c.id === 'claude-md' || /claude|guide/iu.test(`${c.id} ${c.title}`));
  assert.ok(hit, `no root agent guide check in context: ${result.checks.map((c) => c.id).join(', ')}`);
  return hit;
};

void test('default claude provider checks CLAUDE.md in context', (t) => {
  const okRoot = repo(t);
  assert.equal(rootGuideCheck(okRoot).status, 'pass');

  const bigRoot = repo(t, { files: { 'CLAUDE.md': BIG } });
  assert.equal(rootGuideCheck(bigRoot).status, 'warn');

  const missingRoot = repo(t, { files: { 'CLAUDE.md': null } });
  assert.equal(rootGuideCheck(missingRoot).status, 'fail');
});

/** The items of a health result, checks or warnings, that name `swarm.optimizer`: the optimizer note. */
const optimizerNotes = (health) =>
  [...health.checks, ...(health.warnings ?? [])].filter((item) => /swarm\.optimizer/u.test(JSON.stringify(item)));

void test('a repo with no swarm.optimizer key gets one info note naming the default and swarm.optimizer: false', (t) => {
  const notes = optimizerNotes(runChecks({ root: repo(t), exec: fakeExec() }));
  assert.equal(notes.length, 1, JSON.stringify(notes));
  const text = JSON.stringify(notes[0]);
  assert.match(text, /default/iu);
  assert.match(text, /swarm\.optimizer:\s*false/u);
});

void test('the optimizer note does not block Start', (t) => {
  const root = repo(t);
  const health = runChecks({ root, exec: fakeExec() });
  const [note] = optimizerNotes(health);
  assert.ok(note, 'no optimizer note');
  assert.notEqual(note.blocking, true, JSON.stringify(note));
  assert.ok(!blocksStart(note), JSON.stringify(note));
  const off = runChecks({ root: repo(t, { config: { ...CONFIG, swarm: { optimizer: false } } }), exec: fakeExec() });
  assert.equal(health.blocking, off.blocking);
});

void test('the next health run on the same repo does not return the optimizer note', (t) => {
  const root = repo(t);
  assert.equal(optimizerNotes(runChecks({ root, exec: fakeExec() })).length, 1);
  assert.equal(optimizerNotes(runChecks({ root, exec: fakeExec() })).length, 0);
  assert.equal(optimizerNotes(runChecks({ root, exec: fakeExec() })).length, 0);
});

void test('a repo that sets swarm.optimizer, to anything, never gets the optimizer note', (t) => {
  for (const optimizer of [false, true, {}, { cost: 40 }]) {
    const root = repo(t, { config: { ...CONFIG, swarm: { optimizer } } });
    for (let pass = 0; pass < 2; pass += 1) {
      const notes = optimizerNotes(runChecks({ root, exec: fakeExec() }));
      assert.deepEqual(notes, [], `${JSON.stringify(optimizer)}: ${JSON.stringify(notes)}`);
    }
  }
});

// The GitHub API budget card. Each test takes a time hours after the one before, so no cached answer carries over.
let apiTime = Date.now();
const nextTime = () => (apiTime += 3 * 3600e3);

const apiCheck = () => {
  const check = trackerChecks.find((c) => c.title === 'GitHub API');
  assert.ok(check, 'a tracker check titled "GitHub API"');
  return check;
};

/** A reset at 14:37 local time, in epoch seconds. */
const RESET = new Date(2027, 0, 5, 14, 37).getTime() / 1000;
const RESET_TEXT = /(?:\b14|\b0?2)[:.h]37/u;

const budget = (used, limit = 5000) => ({ limit, used, remaining: limit - used, reset: RESET });

/** A fake `exec` that answers `rate_limit` with these budgets and counts the calls. */
function rateLimit({ core = budget(2500), graphql = budget(2500) } = {}) {
  const calls = [];
  const exec = (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (!line.includes('rate_limit')) {
      return '';
    }
    calls.push(line);
    return JSON.stringify({ resources: { core, graphql }, rate: core });
  };
  return { calls, exec };
}

const apiOutcome = (t, budgets) => apiCheck().run(repo(t), { exec: rateLimit(budgets).exec, now: () => nextTime() });

void test('the GitHub API card is in the tracker group and shows both budgets', (t) => {
  assert.equal(apiCheck().group, 'tracker');
  const outcome = apiOutcome(t, { core: budget(1234), graphql: budget(2345, 4800) });
  assert.equal(outcome.status, 'pass');
  for (const value of [1234, 5000, 2345, 4800]) {
    assert.match(JSON.stringify(outcome), new RegExp(String.raw`\b${value}\b`, 'u'));
  }
});

for (const name of ['core', 'graphql']) {
  void test(`the GitHub API check warns above 80% of ${name}`, (t) => {
    const outcome = apiOutcome(t, { [name]: budget(4250) });
    assert.equal(outcome.status, 'warn');
    assert.match(outcome.detail, RESET_TEXT);
  });

  void test(`the GitHub API check fails when ${name} is spent`, (t) => {
    const outcome = apiOutcome(t, { [name]: budget(5000) });
    assert.equal(outcome.status, 'fail');
    assert.match(outcome.detail, RESET_TEXT);
  });
}

void test('the GitHub API check reads rate_limit at most once a minute', (t) => {
  const root = repo(t);
  const { calls, exec } = rateLimit();
  const check = apiCheck();
  const start = nextTime();
  const at = (ms) => check.run(root, { exec, now: () => start + ms });
  assert.equal(at(0).status, 'pass');
  assert.equal(at(30e3).status, 'pass');
  assert.equal(calls.length, 1);
  at(61e3);
  assert.equal(calls.length, 2);
});

for (const [why, message] of [
  ['there is no gh login', 'To get started with GitHub CLI, please run: gh auth login'],
  ['rate_limit fails', 'gh: Server Error (HTTP 500)'],
]) {
  const exec = () => {
    throw failure(message);
  };
  void test(`the GitHub API check is skipped, and says so, when ${why}`, (t) => {
    const outcome = apiCheck().run(repo(t), { exec, now: () => nextTime() });
    assert.equal(outcome.status, 'skip');
    assert.match(outcome.detail, /gh\b|rate.?limit|login/iu);
  });
}
