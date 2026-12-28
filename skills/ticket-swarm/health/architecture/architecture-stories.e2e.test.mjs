import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { architectureOf } from './architecture.mjs';
import { checkStories } from './architecture-stories.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const exec = (cmd, args, options) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...options });
const git = (cwd, ...args) => exec('git', args, { cwd }).trim();

const textOf = (finding) => (typeof finding === 'string' ? finding : JSON.stringify(finding));
const findingsAbout = (findings, ...words) =>
  findings.filter((finding) => words.every((word) => textOf(finding).includes(word)));
const storyOf = (snapshot, id) => snapshot.stories.find((story) => story.id === id);

function repoOf(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'story-checks-'));
  after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', 'the repo');
  return root;
}

let fixturePromise = null;
function fixtureSnapshot() {
  fixturePromise ??= (async () => {
    const repo = await makeArchitectureRepo();
    after(() => repo.cleanup());
    return architectureOf(repo.root, { exec });
  })();
  return fixturePromise;
}

test('a story with no steps has no path and is a finding', async () => {
  const snapshot = await fixtureSnapshot();
  const story = storyOf(snapshot, 'share-a-save');
  assert.ok(story, 'the story is in the snapshot');
  assert.equal(story.hasPath, false);
  assert.deepEqual(story.steps, []);
  assert.ok(findingsAbout(snapshot.findings, 'Share a save').length > 0, 'a finding names the story');
});

test('a story with a path lists each step with its part and file', async () => {
  const snapshot = await fixtureSnapshot();
  const story = storyOf(snapshot, 'play-a-level');
  assert.equal(story.hasPath, true);
  assert.equal(story.steps.length, 3);
  const [first, second] = story.steps;
  assert.equal(first.n, 1);
  assert.equal(first.file, 'webui/play.mjs');
  assert.equal(first.part, 'Web UI');
  assert.equal(first.reach, 'first');
  assert.equal(first.broken, false);
  assert.equal(second.file, 'rendering/draw.mjs');
  assert.equal(second.part, 'Rendering');
});

test('a step that reaches a part with no interface is marked as having no clear contract', async () => {
  const snapshot = await fixtureSnapshot();
  const step = storyOf(snapshot, 'play-a-level').steps[1];
  assert.equal(step.reach, 'none');
});

test('a step that reaches the next by an import of an inner file goes around the interface', async () => {
  const snapshot = await fixtureSnapshot();
  const step = storyOf(snapshot, 'save-a-game').steps[1];
  assert.equal(step.file, 'saves/store.mjs');
  assert.equal(step.part, 'Saves');
  assert.equal(step.reach, 'around');
  assert.equal(step.name, null);
  assert.equal(step.broken, false);
});

test('a step whose file cannot reach the next is broken, and a finding names the story, the step and the file', async () => {
  const snapshot = await fixtureSnapshot();
  const step = storyOf(snapshot, 'play-a-level').steps[1];
  assert.equal(step.broken, true);
  assert.equal(step.file, 'rendering/draw.mjs');
  assert.ok(findingsAbout(snapshot.findings, 'Play a level', 'rendering/draw.mjs').length > 0);
});

test('a surface of the map doc that no story starts on is a finding', async () => {
  const snapshot = await fixtureSnapshot();
  assert.ok(findingsAbout(snapshot.findings, 'game export').length > 0);
});

test('checkStories returns the stories with their steps and the findings', async () => {
  const snapshot = await fixtureSnapshot();
  const checked = checkStories(snapshot);
  assert.ok(Array.isArray(checked.stories));
  assert.ok(Array.isArray(checked.findings));
  assert.equal(checked.stories.find((story) => story.id === 'share-a-save').hasPath, false);
  assert.equal(checked.stories.find((story) => story.id === 'play-a-level').steps[1].broken, true);
});

const MAP = `# Map

## Front

The pages a player sees.
Surface: the browser page

- **Screen**: Shows the page. \`web/screen.mjs\`

## Ledger

Keeps the entries.
Interface: \`ledger/index.mjs\`
Contract: files on disk, ledger/format.mjs, for Export

- **Entries**: Keeps them. \`ledger/index.mjs\`, \`ledger/store.mjs\`, \`ledger/format.mjs\`

## Export

Writes the entries to a file.

- **Export run**: Writes one entry. \`export/run.mjs\`
`;

const STORIES = `# Stories

## In the browser

Part: Front

### Save an entry

1. The user saves. \`web/screen.mjs\`
2. The entry is kept. \`ledger/index.mjs\`

### Reach past the interface

1. The user saves. \`web/screen.mjs\`
2. The entry is kept. \`ledger/store.mjs\`

### Export an entry

1. The user exports. \`web/screen.mjs\`
2. The entry is written. \`export/run.mjs\`

### Write the file

1. The entry is written. \`export/run.mjs\`
2. The file is saved. \`ledger/format.mjs\`

### Loop back

1. The entry is written. \`export/run.mjs\`
2. The entry is kept. \`ledger/store.mjs\`

### Print an entry

1. The user prints. \`web/screen.mjs\`
2. The page prints. \`web/print.mjs\`
`;

const FILES = {
  'README.md': '# Ledger\n\nA small app.\n',
  'web/screen.mjs': [
    "import { save } from '../ledger/index.mjs';",
    "import { write } from '../ledger/store.mjs';",
    "import { run } from '../export/run.mjs';",
    '',
    'export const onSave = (entry) => save(entry);',
    'export const onWrite = (entry) => write(entry);',
    'export const onExport = (entry) => run(entry);',
    '',
  ].join('\n'),
  'ledger/index.mjs': "export { encode as save } from './format.mjs';\n",
  'ledger/store.mjs': [
    "import { encode } from './format.mjs';",
    "import { run } from '../export/run.mjs';",
    '',
    'export const write = (entry) => encode(run(entry));',
    '',
  ].join('\n'),
  'ledger/format.mjs': 'export const encode = (entry) => JSON.stringify(entry);\n',
  'export/run.mjs': [
    "import { write } from '../ledger/store.mjs';",
    '',
    'export const run = (entry) => write(entry);',
    '',
  ].join('\n'),
  'docs/MAP.md': MAP,
  'docs/STORIES.md': STORIES,
};

let storyPromise = null;
function storyRepoSnapshot() {
  storyPromise ??= (async () => architectureOf(repoOf(FILES), { exec }))();
  return storyPromise;
}

test('a step reached through an interface name records the part, the file and the name', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'save-an-entry').steps[1];
  assert.equal(step.file, 'ledger/index.mjs');
  assert.equal(step.part, 'Ledger');
  assert.equal(step.reach, 'interface');
  assert.equal(step.name, 'save');
  assert.equal(step.broken, false);
});

test('a step that goes around the interface is marked as having no clear contract', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'reach-past-the-interface').steps[1];
  assert.equal(step.reach, 'around');
  assert.equal(step.name, null);
});

test('a step that reaches a part with no interface is marked as having no clear contract', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'export-an-entry').steps[1];
  assert.equal(step.part, 'Export');
  assert.equal(step.reach, 'none');
});

test('a step that reaches the next through a declared contract is not broken', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'write-the-file').steps[1];
  assert.equal(step.file, 'ledger/format.mjs');
  assert.equal(step.reach, 'declared');
  assert.equal(step.broken, false);
});

test('a step that closes a cycle is marked as having no clear contract', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'loop-back').steps[1];
  assert.equal(step.file, 'ledger/store.mjs');
  assert.equal(step.reach, 'cycle');
});

test('a step whose file is gone is broken, and a finding names the story, the step and the file', async () => {
  const snapshot = await storyRepoSnapshot();
  const step = storyOf(snapshot, 'print-an-entry').steps[1];
  assert.equal(step.file, 'web/print.mjs');
  assert.equal(step.broken, true);
  assert.ok(findingsAbout(snapshot.findings, 'Print an entry', 'web/print.mjs').length > 0);
});

const LINK_FILES = {
  'README.md': '# App\n\nA small app.\n',
  'ui/plan.mjs': "export const load = () => fetch('/plan/data');\n",
  'srv/plan-routes.mjs': [
    'export const planRoutes = (req) => {',
    "  if (req.url === '/plan/data') {",
    '    return { ok: true };',
    '  }',
    '  return null;',
    '};',
    '',
  ].join('\n'),
  'bin/cli.mjs': [
    "import { spawnSync } from 'node:child_process';",
    "import path from 'node:path';",
    '',
    "const script = path.join(import.meta.dirname, '..', 'tool', 'board.mjs');",
    'export const run = () => spawnSync(process.execPath, [script]);',
    '',
  ].join('\n'),
  'tool/board.mjs': "console.log('board');\n",
  'docs/MAP.md': [
    '# Map',
    '',
    '## Front',
    '',
    'The pages.',
    'Surface: the browser page',
    '',
    '- **Plan page**: Shows the plan. `ui/plan.mjs`',
    '',
    '## Server',
    '',
    'Serves routes.',
    '',
    '- **Plan routes**: Plan data. `srv/plan-routes.mjs`',
    '',
    '## Cli',
    '',
    'The command line.',
    'Surface: the terminal',
    '',
    '- **Cli**: Runs commands. `bin/cli.mjs`',
    '',
    '## Tool',
    '',
    'The board tool.',
    '',
    '- **Board**: Reads the board. `tool/board.mjs`',
    '',
  ].join('\n'),
  'docs/STORIES.md': [
    '# Stories',
    '',
    '## In the browser',
    '',
    'Part: Front',
    '',
    '### Open the plan',
    '',
    '1. The page loads. `ui/plan.mjs`',
    '2. The server answers. `srv/plan-routes.mjs`',
    '',
    '## In the terminal',
    '',
    'Part: Cli',
    '',
    '### Show the board',
    '',
    '1. The user runs it. `bin/cli.mjs`',
    '2. The board is read. `tool/board.mjs`',
    '',
  ].join('\n'),
};

test('a step from a page to the handler of the route it fetches is not broken', async () => {
  const snapshot = await architectureOf(repoOf(LINK_FILES), { exec });
  const step = storyOf(snapshot, 'open-the-plan').steps[1];
  assert.equal(step.file, 'srv/plan-routes.mjs');
  assert.equal(step.broken, false);
  assert.equal(findingsAbout(snapshot.findings, 'Open the plan').length, 0);
});

test('a step from a module to the script it spawns is not broken', async () => {
  const snapshot = await architectureOf(repoOf(LINK_FILES), { exec });
  const step = storyOf(snapshot, 'show-the-board').steps[1];
  assert.equal(step.file, 'tool/board.mjs');
  assert.equal(step.broken, false);
  assert.equal(findingsAbout(snapshot.findings, 'Show the board').length, 0);
});

const DOC_MAP = `# Map

## Guide

Tells the user how to run the tool.
Surface: the skill

- **Skill**: The skill doc. \`skill/SKILL.md\`, \`skill/other.md\`

## Tool

Runs things.

- **Run**: Runs. \`tool/run.mjs\`, \`tool/lone.mjs\`
`;

const DOC_STORIES = `# Stories

## With the skill

Part: Guide

### Run with the skill

1. The user reads the skill. \`skill/SKILL.md\`
2. The tool runs. \`tool/run.mjs\`

### Run with a silent doc

1. The user reads the other doc. \`skill/other.md\`
2. The tool runs. \`tool/lone.mjs\`
`;

test('a step whose doc names the next step file is not a gap; a doc that does not name it still is', async () => {
  const root = repoOf({
    'docs/MAP.md': DOC_MAP,
    'docs/STORIES.md': DOC_STORIES,
    'skill/SKILL.md': '# Skill\n\nRun it with `tool/run.mjs`.\n',
    'skill/other.md': '# Other\n\nNothing about files here.\n',
    'tool/run.mjs': 'export const run = () => 1;\n',
    'tool/lone.mjs': 'export const lone = () => 2;\n',
  });
  const snapshot = await architectureOf(root, { exec });
  const named = storyOf(snapshot, 'run-with-the-skill');
  assert.equal(named.steps[0].broken, false);
  assert.equal(findingsAbout(snapshot.findings, 'Run with the skill').length, 0);
  const silent = storyOf(snapshot, 'run-with-a-silent-doc');
  assert.equal(silent.steps[0].broken, true);
  assert.ok(findingsAbout(snapshot.findings, 'Run with a silent doc', 'skill/other.md').length > 0);
});

const storyWorld = (paths, imports, contracts = []) => ({
  parts: [
    { name: 'A', interfaceFiles: [], contracts: [] },
    { name: 'B', interfaceFiles: [], contracts },
  ],
  files: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4'].map((file) => ({
    path: file,
    part: file.startsWith('a') ? 'A' : 'B',
  })),
  imports: imports.map(([file, target]) => ({ file, target, names: [] })),
  stories: [{ id: 's', name: 'S', part: 'A', steps: paths.map((file, at) => ({ n: at + 1, file })) }],
});

const reachesOf = (...world) => {
  const { stories, findings } = checkStories(storyWorld(...world));
  const broken = findings.filter((one) => one.kind === 'story-step-broken').length;
  return [stories[0].steps.map((step) => step.reach).slice(1), broken];
};

test('a step is linked to any step before it, in either direction, up to four files away', () => {
  assert.deepEqual(reachesOf(['a1', 'a1'], []), [['interface'], 0]);
  assert.deepEqual(reachesOf(['a1', 'b1'], [['b1', 'a1']]), [['through'], 0]);
  assert.deepEqual(
    reachesOf(
      ['a1', 'a2', 'b1'],
      [
        ['a1', 'a2'],
        ['a1', 'b1'],
      ],
    ),
    [['interface', 'through'], 0],
  );
  const chain = [
    ['a1', 'a2'],
    ['a2', 'a3'],
    ['a3', 'b1'],
    ['b1', 'b2'],
    ['b2', 'b3'],
  ];
  assert.deepEqual(reachesOf(['a1', 'b2'], chain), [['through'], 0]);
  assert.deepEqual(reachesOf(['a1', 'b3'], chain), [['none'], 1]);
  const contract = { kind: 'messages', where: 'b4', for: 'A' };
  assert.deepEqual(reachesOf(['a1', 'b4'], [], [contract]), [['declared'], 0]);
  assert.deepEqual(reachesOf(['b4', 'a1'], [], [contract]), [['declared'], 0]);
});
