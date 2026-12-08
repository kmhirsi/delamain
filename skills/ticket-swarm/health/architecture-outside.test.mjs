// What the product relies on and the repo does not hold (SPEC 5.10): the operations the code runs on each system
// outside set against those the map doc names, the data files with their readers, and the Security findings. Each
// test gives the texts of a small repo, in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataKind, dataOf, outsideFindings, outsideOf, securityFindings } from './architecture-outside.mjs';

const TEXTS = new Map([
  [
    'core/board.mjs',
    [
      "import { execFileSync } from 'node:child_process';",
      "export const read = (id) => execFileSync('gh', ['issue', 'view', id]);",
      "export const merge = (id) => execFileSync('gh', ['pr', 'merge', id]);",
      "export const rules = () => readFileSync(path.join(root, 'docs', 'rules.md'));",
    ].join('\n'),
  ],
  [
    'ui/server.mjs',
    [
      "import { createServer } from 'node:http';",
      'export const serve = () => createServer(handle).listen(0);',
      "export const close = (id) => execFileSync('gh', ['issue', 'close', id]);",
      'export const open = (line) => spawn(line, { shell: true });',
      "const page = readFileSync(new URL('./page.html', import.meta.url));",
    ].join('\n'),
  ],
  ['ui/server.test.mjs', "execFileSync('gh', ['repo', 'delete']); readFileSync('fixtures/board.json');"],
  ['harness/fake.mjs', "export const wipe = () => execFileSync('gh', ['repo', 'delete']);"],
]);
const FILES = [
  { path: 'core/board.mjs', part: 'Board' },
  { path: 'ui/server.mjs', part: 'Pages' },
  { path: 'ui/server.test.mjs', part: 'Pages' },
  { path: 'harness/fake.mjs', part: 'Harness' },
];
const GITHUB = {
  name: 'GitHub',
  purpose: 'the issues of a repo.',
  commands: ['gh'],
  packages: [],
  usedBy: [],
  operations: [
    { name: 'issue view', kind: 'read' },
    { name: 'issue edit', kind: 'change' },
    { name: 'pr merge', kind: 'hard' },
  ],
  door: 'Board',
  brings: 'the text of issues, which anyone can write',
};
const READ = { files: FILES, imports: [], texts: TEXTS, support: ['Harness'] };

const github = () => outsideOf([GITHUB], READ)[0];

test('each operation the map doc names has the files that run it, and one it does not name has no kind', () => {
  const system = github();
  const byName = new Map(system.operations.map((one) => [one.name, one]));
  assert.deepEqual(byName.get('issue view'), { name: 'issue view', kind: 'read', files: ['core/board.mjs'] });
  assert.deepEqual(byName.get('pr merge'), { name: 'pr merge', kind: 'hard', files: ['core/board.mjs'] });
  assert.deepEqual(byName.get('issue edit'), { name: 'issue edit', kind: 'change', files: [] });
  assert.deepEqual(byName.get('issue close'), { name: 'issue close', kind: null, files: ['ui/server.mjs'] });
  assert.equal(system.door, 'Board');
  assert.equal(system.brings, GITHUB.brings);
});

test('the operations of a test file and of a part of the support tier are not those of the product', () => {
  assert.ok(!github().operations.some((one) => one.name === 'repo delete'));
});

test('the parts that reach a system are those whose code calls its command', () => {
  const users = new Map(github().users.map((user) => [user.part, user.files]));
  assert.deepEqual(users.get('Board'), ['core/board.mjs']);
  assert.deepEqual(users.get('Pages'), ['ui/server.mjs']);
});

test('the findings name an operation the map doc lacks, one no code runs, and a part around the door', () => {
  const found = new Map(outsideFindings([github()], ['Harness']).map((one) => [one.kind, one]));
  assert.deepEqual([...found.keys()].toSorted(), ['outside-door', 'outside-gone', 'outside-undeclared']);
  assert.match(found.get('outside-undeclared').text, /`issue close` on GitHub/u);
  assert.deepEqual(found.get('outside-undeclared').places, ['ui/server.mjs']);
  assert.match(found.get('outside-gone').text, /`issue edit`/u);
  assert.equal(found.get('outside-gone').severity, 'info');
  assert.deepEqual(found.get('outside-door').parts, ['Pages']);
  assert.match(found.get('outside-door').text, /around its door, Board/u);
});

test('a system whose interface matches the map doc and is reached by its door alone has no finding', () => {
  const exact = { ...GITHUB, operations: [GITHUB.operations[0], GITHUB.operations[2]] };
  const files = FILES.filter((file) => file.part === 'Board');
  assert.deepEqual(outsideFindings(outsideOf([exact], { ...READ, files })), []);
});

test('a file that is read and not run has a kind, and code has none', () => {
  assert.equal(dataKind('skills/tdd/SKILL.md'), 'Agent instructions');
  assert.equal(dataKind('skills/app/fixtures/board.json'), 'Test data');
  assert.equal(dataKind('package.json'), 'Config');
  assert.equal(dataKind('docs/SPEC.md'), 'Docs');
  assert.equal(dataKind('ui/page.html'), 'Styles and pages');
  assert.equal(dataKind('ui/logo.svg'), 'Images and fonts');
  assert.equal(dataKind('ui/server.mjs'), null);
});

test('the data of a repo is its files by kind, each with the parts whose code names it', () => {
  const tracked = [...TEXTS.keys(), 'docs/rules.md', 'ui/page.html', 'fixtures/board.json', 'docs/alone.md'];
  const lines = new Map([
    ['docs/rules.md', 40],
    ['docs/alone.md', 10],
    ['ui/page.html', 20],
    ['fixtures/board.json', 5],
  ]);
  const data = new Map(dataOf({ tracked, lines, texts: TEXTS }, FILES).map((one) => [one.kind, one]));
  assert.deepEqual([...data.keys()], ['Test data', 'Docs', 'Styles and pages']);
  const docs = data.get('Docs');
  assert.equal(docs.lines, 50);
  assert.deepEqual(
    docs.files.map((file) => [file.path, file.readers]),
    [
      ['docs/rules.md', ['core/board.mjs']],
      ['docs/alone.md', []],
    ],
  );
  assert.deepEqual(docs.readers, [{ part: 'Board', files: ['core/board.mjs'], reads: ['docs/rules.md'] }]);
  assert.deepEqual(data.get('Styles and pages').readers, [
    { part: 'Pages', files: ['ui/server.mjs'], reads: ['ui/page.html'] },
  ]);
  // A test names test data, and no other kind counts a test as a reader.
  assert.deepEqual(data.get('Test data').files[0].readers, ['ui/server.test.mjs']);
});

test('the Security findings name what comes in, the open port, what is hard to undo and each shell', () => {
  const found = securityFindings([github()], READ);
  assert.ok(found.every((one) => one.lens === 'security' && one.id.startsWith('security:')));
  const byId = new Map(found.map((one) => [one.id, one]));
  assert.deepEqual([...byId.keys()].toSorted(), [
    'security:brings:GitHub',
    'security:hard:GitHub:Board',
    'security:port:Pages',
    'security:shell:Pages',
  ]);
  assert.match(byId.get('security:brings:GitHub').text, /brings in the text of issues/u);
  assert.deepEqual(byId.get('security:brings:GitHub').parts, ['Board', 'Pages']);
  assert.deepEqual(byId.get('security:port:Pages').places, ['ui/server.mjs']);
  assert.match(byId.get('security:hard:GitHub:Board').text, /`pr merge`/u);
  assert.equal(byId.get('security:shell:Pages').severity, 'info');
});
