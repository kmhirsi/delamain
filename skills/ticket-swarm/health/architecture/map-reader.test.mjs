import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMap } from './map-reader.mjs';

const MAP = `# Map

## Pages

The page in the browser. Surface: the views (#map, #plan). Interface: \`ui/api.mjs\`, \`ui/stages.mjs\`.

## Server

The server behind the page, wrapped over
two lines. Contract: HTTP routes, \`ui/routes.mjs\`, for Pages.

- **Serve**: Serves the pages. \`ui/routes.mjs\`

## Runner

Runs the tickets. Other parts reach into its files, so it has none. Contract: files on disk, \`core/files.mjs\` (the state, event log and streams), for Server.

## Health

The checks of a repo. Interface: \`core/index.mjs\`.

- **Checks**: Checks the repo. \`core/index.mjs\`, \`core/a.mjs\`
`;

const TRACKED = ['core/a.mjs', 'core/files.mjs', 'core/index.mjs', 'ui/api.mjs', 'ui/routes.mjs', 'ui/stages.mjs'];

const part = (name) => readMap(MAP, TRACKED).parts.find((one) => one.name === name);

test('an Interface: inside the paragraph of a part names its interface files', () => {
  assert.deepEqual(part('Pages').interfaceFiles, ['ui/api.mjs', 'ui/stages.mjs']);
  assert.deepEqual(part('Health').interfaceFiles, ['core/index.mjs']);
  assert.match(part('Pages').surface ?? '', /the views \(#map, #plan\)/u);
});

test('a Contract: inside the paragraph of a part is a contract with its kind, place and part', () => {
  for (const [name, kind, where, user] of [
    ['Server', 'HTTP routes', 'ui/routes.mjs', 'Pages'],
    ['Runner', 'files on disk', 'core/files.mjs', 'Server'],
  ]) {
    const { contracts } = part(name);
    assert.equal(contracts.length, 1, `the contracts of ${name}: ${JSON.stringify(contracts)}`);
    assert.equal(contracts[0].kind, kind);
    assert.ok(contracts[0].where.includes(where), contracts[0].where);
    assert.equal(contracts[0].for, user);
  }
});

test('a part with no Interface: has no interface file, also when its paragraph names a Contract: path', () => {
  assert.deepEqual(part('Server').interfaceFiles, []);
  assert.deepEqual(part('Runner').interfaceFiles, []);
});

test('the sentences before an inline keyword stay the purpose of the part', () => {
  assert.match(part('Pages').purpose, /^The page in the browser\./u);
  assert.match(part('Server').purpose, /^The server behind the page, wrapped over two lines\./u);
  for (const name of ['Pages', 'Server', 'Runner', 'Health']) {
    assert.doesNotMatch(part(name).purpose, /(?:Surface|Interface|Contract):/u, `the purpose of ${name}`);
  }
});

test('a path in a sentence after an inline Interface: is not an interface file', () => {
  const text = `## Health

The checks. Interface: \`core/index.mjs\`. Inside it, \`core/a.mjs\` does the work.
`;
  assert.deepEqual(readMap(text, TRACKED).parts[0].interfaceFiles, ['core/index.mjs']);
});

const TIERED = `# Map

## Pages

The page. Surface: the views. Tier: front.

- **Views**: Draws. \`ui/view.mjs\`

## Board

The board library and its command. Surface: app board. Interface: \`core/board.mjs\`. Tier: back.

- **Board**: Reads the board. \`core/board.mjs\`

## Fixtures

The fakes of the tests. Tier: support.

- **Fakes**: Fakes. \`core/fake.mjs\`

## Outside

What the product relies on and the repo does not hold.

- **GitHub**: the issues and the board of a repo, through the gh CLI. Commands: \`gh\`.
- **Database**: the store of the runs. Packages: \`pg\`, \`pg-pool\`.
- **Agent CLIs**: the CLIs that run each agent; the command of each is in a config. Used by: Board, Pages.
`;

test('Tier: names the tier of a part, and a part with none has none', () => {
  const { parts } = readMap(TIERED, ['ui/view.mjs', 'core/board.mjs', 'core/fake.mjs']);
  assert.deepEqual(
    parts.map((one) => [one.name, one.tier]),
    [
      ['Pages', 'front'],
      ['Board', 'back'],
      ['Fixtures', 'support'],
    ],
  );
  assert.equal(parts[1].purpose, 'The board library and its command.');
  assert.deepEqual(parts[1].interfaceFiles, ['core/board.mjs']);
  assert.equal(readMap(MAP, []).parts[0].tier, null);
});

test('Tier: assets is a tier of its own', () => {
  const map = '# Map\n\n## Images\n\nThe logos. Tier: assets.\n\n- **Logos**: Logos. `ui/logo.svg`\n';
  assert.equal(readMap(map, ['ui/logo.svg']).parts[0].tier, 'assets');
});

test('the Outside section is no part: each bullet is a system with its commands, packages and users', () => {
  const { parts, outside } = readMap(TIERED, ['ui/view.mjs', 'core/board.mjs', 'core/fake.mjs']);
  assert.ok(!parts.some((one) => one.name === 'Outside'));
  assert.deepEqual(outside, [
    {
      name: 'GitHub',
      purpose: 'the issues and the board of a repo, through the gh CLI.',
      commands: ['gh'],
      packages: [],
      usedBy: [],
      operations: [],
      door: null,
      brings: null,
      roles: [],
      why: null,
    },
    {
      name: 'Database',
      purpose: 'the store of the runs.',
      commands: [],
      packages: ['pg', 'pg-pool'],
      usedBy: [],
      operations: [],
      door: null,
      brings: null,
      roles: [],
      why: null,
    },
    {
      name: 'Agent CLIs',
      purpose: 'the CLIs that run each agent; the command of each is in a config.',
      commands: [],
      packages: [],
      usedBy: ['Board', 'Pages'],
      operations: [],
      door: null,
      brings: null,
      roles: [],
      why: null,
    },
  ]);
  assert.deepEqual(readMap(MAP, []).outside, []);
});

test('a system outside has its interface: operations by kind, its door and what it brings in', () => {
  const doc = [
    '# Map',
    '',
    '## Board',
    '',
    'Reads the board.',
    '',
    '- `core/board.mjs`',
    '',
    '## Outside',
    '',
    '- **GitHub**: the issues of a repo. Commands: `gh`. Reads: `issue view`, `api`. Changes: `issue edit`.',
    '  Hard to undo: `pr merge`. Door: Board. Brings in: the text of issues, which anyone can write.',
    '  Role: Product, storage. Why: the tickets of a run and its results live there.',
    '',
  ].join('\n');
  const [github] = readMap(doc, ['core/board.mjs']).outside;
  assert.deepEqual(github, {
    name: 'GitHub',
    purpose: 'the issues of a repo.',
    commands: ['gh'],
    packages: [],
    usedBy: [],
    operations: [
      { name: 'issue view', kind: 'read' },
      { name: 'api', kind: 'read' },
      { name: 'issue edit', kind: 'change' },
      { name: 'pr merge', kind: 'hard' },
    ],
    door: 'Board',
    brings: 'the text of issues, which anyone can write',
    roles: ['product', 'storage'],
    why: 'the tickets of a run and its results live there',
  });
});
