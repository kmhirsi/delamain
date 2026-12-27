import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waysOf } from './architecture-ways.mjs';
import {
  dataKind,
  dataOf,
  handleOf,
  listedOf,
  outsideFindings,
  outsideOf,
  securityFindings,
} from './architecture-outside.mjs';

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
  roles: ['product', 'storage'],
  why: 'the tickets of a run live there',
};
const READ = { files: FILES, imports: [], texts: TEXTS, support: ['Harness'] };

const ways = waysOf({ tracked: [...TEXTS.keys()], texts: TEXTS, files: FILES, support: ['Harness'] }).found;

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

test('a system with a role, a reason, its operations and its door has a clear contract', () => {
  const exact = { ...GITHUB, operations: [GITHUB.operations[0], GITHUB.operations[2]] };
  const files = FILES.filter((file) => file.part === 'Board');
  const [system] = outsideOf([exact], { ...READ, files });
  assert.deepEqual(system.contract, { clear: true, missing: [] });
  assert.deepEqual(system.roles, ['product', 'storage']);
  assert.equal(system.named, true);
});

test('the contract of a system names what the map doc does not say of it', () => {
  const bare = { ...GITHUB, roles: [], why: null, operations: [], door: null };
  const [system] = outsideOf([bare], READ);
  assert.equal(system.contract.clear, false);
  assert.deepEqual(system.contract.missing, [
    'No role: what the repo relies on it for',
    'No reason: why the repo relies on it',
    'Its operations are not in the map doc',
  ]);
  const [finding] = outsideFindings([system], ['Harness']);
  assert.equal(finding.kind, 'outside-reason');
  assert.equal(finding.severity, 'warning');
  assert.match(finding.text, /GitHub is in docs\/MAP\.md with no role and no reason/u);
  const [odd] = outsideOf([{ ...GITHUB, roles: ['fun'] }], READ);
  assert.ok(odd.contract.missing.includes('A role that is not known: fun'));
  assert.ok(odd.contract.missing.includes('The code runs operations the map doc does not name'));
  assert.match(outsideFindings([odd], ['Harness'])[0].text, /the role `fun`, which is not known/u);
});

test('three parts that reach a system with no door leave its contract open', () => {
  const texts = new Map([...TEXTS, ['cli/run.mjs', "execFileSync('gh', ['issue', 'view', id]);"]]);
  const files = [...FILES, { path: 'cli/run.mjs', part: 'CLI' }];
  const [system] = outsideOf([{ ...GITHUB, door: null }], { ...READ, files, texts });
  assert.ok(system.contract.missing.includes('No one door: 3 parts reach it directly'));
});

test('a package the code imports or the package file names is a system that has to say why it is there', () => {
  const listed = listedOf(
    JSON.stringify({ dependencies: { pg: '1' }, devDependencies: { prettier: '3' }, peerDependencies: { pg: '1' } }),
  );
  assert.deepEqual(
    [...listed],
    [
      ['prettier', 'dev'],
      ['pg', 'runtime'],
    ],
  );
  assert.deepEqual([...listedOf('{ not json')], []);
  assert.deepEqual([...listedOf(null)], []);
  const imports = [
    { file: 'core/board.mjs', package: 'pg', builtin: false },
    { file: 'core/board.mjs', package: 'yaml', builtin: false },
  ];
  const outside = outsideOf([], { ...READ, imports, listed });
  assert.deepEqual(
    outside.map((one) => [one.name, one.named, one.listed, one.users.length]),
    [
      ['pg', false, 'runtime', 1],
      ['yaml', false, null, 1],
      ['prettier', false, 'dev', 0],
    ],
  );
  const found = new Map(outsideFindings(outside).map((one) => [one.id, one]));
  assert.match(found.get('outside-reason:pg').text, /The code imports `pg`, and docs\/MAP\.md does not say why/u);
  assert.equal(found.get('outside-reason:pg').severity, 'warning');
  assert.match(found.get('outside-reason:prettier').text, /The package file of the repo names `prettier`/u);
  assert.equal(found.get('outside-reason:prettier').severity, 'info');
  const named = {
    name: 'Formatter',
    purpose: 'formats.',
    commands: [],
    packages: ['prettier'],
    roles: ['checks'],
    why: 'one style',
  };
  const formatter = outsideOf([named], { ...READ, listed }).find((one) => one.name === 'Formatter');
  assert.deepEqual(formatter.contract, { clear: true, missing: [] });
  assert.equal(formatter.listed, 'dev');
  assert.deepEqual(outsideFindings([formatter]), []);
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
  assert.deepEqual(data.get('Test data').files[0].readers, ['ui/server.test.mjs']);
});

test('a skill or an agent file is read by the code that names its hyphenated name, not by a longer path', () => {
  assert.equal(handleOf('skills/to-tickets/SKILL.md'), 'to-tickets');
  assert.equal(handleOf('agents/swarm-coder.md'), 'swarm-coder');
  assert.equal(handleOf('skills/tdd/SKILL.md'), 'tdd');
  assert.equal(handleOf('docs/SPEC.md'), null);
  const tracked = ['skills/ticket-swarm/SKILL.md', 'agents/swarm-coder.md', 'run.mjs', 'path.mjs', 'slash.mjs'];
  const texts = new Map([
    ['run.mjs', "spawn('swarm-coder');"],
    ['path.mjs', "import './.claude/skills/ticket-swarm/swarm.mjs';"],
    ['slash.mjs', 'const hint = `/ticket-swarm `;'],
  ]);
  const files = ['run.mjs', 'path.mjs', 'slash.mjs'].map((one) => ({ path: one, part: 'Runner' }));
  const kind = dataOf({ tracked, lines: new Map(), texts }, files).find((one) => one.kind === 'Agent instructions');
  assert.deepEqual(
    kind.files.map((file) => [file.path, file.readers]),
    [
      ['skills/ticket-swarm/SKILL.md', ['slash.mjs']],
      ['agents/swarm-coder.md', ['run.mjs']],
    ],
  );
});

test('the Security findings name what comes in, the open port, what is hard to undo and each command', () => {
  const found = securityFindings([github()], { ...READ, ways });
  assert.ok(found.every((one) => one.lens === 'security' && one.id.startsWith('security:')));
  const byId = new Map(found.map((one) => [one.id, one]));
  assert.deepEqual([...byId.keys()].toSorted(), [
    'security:brings:GitHub',
    'security:hard:GitHub:Board',
    'security:port:Pages',
    'security:shell:Board',
    'security:shell:Pages',
  ]);
  assert.match(byId.get('security:brings:GitHub').text, /brings in the text of issues/u);
  assert.deepEqual(byId.get('security:brings:GitHub').parts, ['Board', 'Pages']);
  assert.deepEqual(byId.get('security:port:Pages').places, ['ui/server.mjs']);
  assert.match(byId.get('security:hard:GitHub:Board').text, /`pr merge`/u);
  assert.equal(byId.get('security:shell:Pages').severity, 'info');
});

const callOut = (file, way, name, more = {}) => ({
  file,
  way,
  side: 'out',
  name,
  lines: [1],
  part: 'Board',
  ...more,
});

test('a part that calls out or uses saved logins is one finding, and its developer tools are none', () => {
  const list = [
    callOut('core/a.mjs', 'out', 'Calls other servers'),
    callOut('core/a.mjs', 'login', 'Uses saved logins'),
    callOut('core/b.mjs', 'out', 'Calls other servers', { dev: true }),
  ];
  const [found, ...rest] = securityFindings([], { ...READ, ways: list });
  assert.deepEqual(rest, []);
  assert.equal(found.id, 'security:out:Board');
  assert.deepEqual(found.places, ['core/a.mjs']);
  assert.match(found.text, /^Board calls other servers and uses saved logins \(a\.mjs\)/u);
});

test('the names the code takes from a package are the interface of its system, test files apart', () => {
  const imports = [
    { file: 'core/board.mjs', package: 'pg', builtin: false, names: ['Pool', 'types'] },
    { file: 'ui/server.mjs', package: 'pg', builtin: false, names: ['Pool'] },
    { file: 'ui/server.test.mjs', package: 'pg', builtin: false, names: ['Client'] },
  ];
  const database = { name: 'Database', purpose: 'the store.', commands: [], packages: ['pg'] };
  const [system] = outsideOf([database], { ...READ, imports });
  assert.deepEqual(system.operations, [
    { name: 'Pool', kind: 'import', files: ['core/board.mjs', 'ui/server.mjs'] },
    { name: 'types', kind: 'import', files: ['core/board.mjs'] },
  ]);
  assert.ok(!outsideFindings([system]).some((one) => one.kind !== 'outside-reason'));
});

test('a system reached by a package alone is a library, which is a note of the Security lens', () => {
  const imports = [{ file: 'core/board.mjs', package: 'pg', builtin: false, names: ['Pool'] }];
  const database = { name: 'Database', purpose: 'the store.', commands: [], packages: ['pg'] };
  const listed = listedOf(JSON.stringify({ dependencies: { pg: '1' } }));
  const outside = outsideOf([GITHUB, database], { ...READ, imports, listed });
  assert.deepEqual(
    outside.map((one) => [one.name, one.kind]),
    [
      ['GitHub', 'service'],
      ['Database', 'library'],
    ],
  );
  const note = securityFindings(outside, READ).find((one) => one.id === 'security:library:Database');
  assert.equal(note.severity, 'info');
  assert.match(note.text, /Database is a library \(`pg`\) that ships with the product: Board uses it/u);
});

test('a skill of one word is read where the code clearly names a skill, and not where the word is only a word', () => {
  const texts = new Map([
    ['a/list.mjs', "const SKILLS = ['to-spec', 'grilling', 'to-tickets'];"],
    ['a/slash.mjs', "run('/grilling now');"],
    ['a/path.mjs', "read('skills/grilling/SKILL.md');"],
    ['a/word.mjs', "const mood = 'grilling'; const kinds = ['grilling', 'baking'];"],
    ['a/lanes.mjs', "const LANES = ['needs-you', 'pr'];"],
  ]);
  const skills = ['skills/grilling/SKILL.md', 'skills/pr/SKILL.md'];
  const files = [...texts.keys(), ...skills].map((file) => ({ path: file, part: 'All' }));
  const data = dataOf({ tracked: files.map((file) => file.path), lines: new Map(), texts }, files);
  const readers = (file) => data.flatMap((kind) => kind.files).find((one) => one.path === file).readers;
  assert.deepEqual(readers(skills[0]).toSorted(), ['a/list.mjs', 'a/path.mjs', 'a/slash.mjs']);
  assert.deepEqual(readers(skills[1]), [], 'a very short word in a list is no skill');
});
