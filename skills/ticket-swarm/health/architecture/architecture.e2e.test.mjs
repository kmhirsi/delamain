import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAP_PLACEHOLDER, readMap } from './map-reader.mjs';
import { readStories } from './stories-reader.mjs';
import { READER, architectureOf, recordArchitecture, writeArchitecture } from './architecture.mjs';
import { recordQuality } from '../quality/quality-history.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const exec = (cmd, args, options) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...options });
const git = (cwd, ...args) => exec('git', args, { cwd }).trim();

const code = (n) => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};\n`).join('');

function repoOf(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'architecture-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'commit.gpgsign', 'false');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', 'the repo');
  return root;
}

async function fixture(t) {
  const repo = await makeArchitectureRepo();
  t.after(() => repo.cleanup());
  return repo;
}

const pathOf = (file) => (typeof file === 'string' ? file : (file?.path ?? file?.file ?? file?.name));
const sentence = (finding) => (typeof finding === 'string' ? finding : JSON.stringify(finding));

function purposesOf(tree, file) {
  const found = [];
  const walk = (value) => {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (!Array.isArray(value)) {
      if (typeof value[file] === 'string') {
        found.push(value[file]);
      }
      const isPlace = Object.hasOwn(value, 'files') || Object.hasOwn(value, 'areas');
      if (!isPlace && Object.values(value).includes(file) && typeof value.purpose === 'string') {
        found.push(value.purpose);
      }
    }
    for (const inner of Object.values(value)) {
      walk(inner);
    }
  };
  walk(tree);
  return found;
}

const label = (term) => (typeof term === 'string' ? term : (term.term ?? term.name));
const OWN_TEXT = new Set(['term', 'name', 'definition', 'text', 'meaning', 'avoid']);

function termsOf(snapshot, name) {
  const places = [...snapshot.parts, ...snapshot.areas].filter((place) => place.name === name);
  const found = new Set(places.flatMap((place) => place.terms ?? []).map(label));
  const entries = Array.isArray(snapshot.terms)
    ? snapshot.terms
    : Object.entries(snapshot.terms ?? {}).map(([term, value]) => ({ term, value }));
  for (const entry of entries) {
    if (typeof entry !== 'object') {
      continue;
    }
    const attached = Object.entries(entry).filter(([key]) => !OWN_TEXT.has(key));
    if (JSON.stringify(attached).includes(JSON.stringify(name))) {
      found.add(label(entry));
    }
  }
  return found;
}

const fileRow = (snapshot, file) => snapshot.files.find((row) => pathOf(row) === file);

const MAP = `# Map

## Swarm and Web UI

The swarm runs tickets and the Web UI shows them.

Surface: the Web UI (#map)

Interface: \`ui/api.mjs\`

Contract: HTTP routes, ui/routes.mjs, for Pages

- **Plan session**: Turns an idea into tickets. Surface: the Plan view (#plan). \`ui/plan.mjs\` (the plan view), \`ui/plan/\`, \`ui/draft-*.mjs\`
- **Server**: Serves the pages. \`ui/routes.mjs\`, \`ui/api.mjs\` (what other parts call)

## Engine

Does the core work.

- **Core**: Computes the numbers. \`core/a.mjs\`
`;

const TRACKED = [
  'core/a.mjs',
  'lost/z.mjs',
  'ui/api.mjs',
  'ui/draft-a.mjs',
  'ui/draft-b.mjs',
  'ui/plan.mjs',
  'ui/plan/x.mjs',
  'ui/plan/y.mjs',
  'ui/routes.mjs',
];

test('the map doc: each ## heading is a part with its purpose, surface, interface and contracts', () => {
  const { parts } = readMap(MAP, TRACKED);
  assert.deepEqual(
    parts.map((part) => part.name),
    ['Swarm and Web UI', 'Engine'],
  );
  const [web, engine] = parts;
  assert.match(web.purpose, /^The swarm runs tickets and the Web UI shows them/u);
  assert.match(web.surface, /the Web UI/u);
  assert.deepEqual(web.interfaceFiles, ['ui/api.mjs']);
  assert.equal(web.contracts.length, 1);
  const contract = JSON.stringify(web.contracts[0]);
  for (const piece of ['HTTP routes', 'ui/routes.mjs', 'Pages']) {
    assert.ok(contract.includes(piece), `the contract names ${piece}: ${contract}`);
  }
  assert.match(engine.purpose, /^Does the core work/u);
  assert.ok(!engine.surface, 'Engine has no surface');
  assert.deepEqual(engine.interfaceFiles ?? [], [], 'a part with no Interface: line has no interface');
  assert.deepEqual(engine.contracts ?? [], []);
});

test('the map doc: a bold bullet is an area with its files, its entry and the purpose of each file', () => {
  const map = readMap(MAP, TRACKED);
  const [web, engine] = map.parts;
  assert.deepEqual(
    web.areas.map((area) => area.name),
    ['Plan session', 'Server'],
  );
  const [plan, server] = web.areas;
  assert.match(plan.purpose, /^Turns an idea into tickets/u);
  assert.match(plan.surface, /the Plan view/u);
  assert.ok(!server.surface, 'Server has no surface');
  assert.equal(pathOf(plan.entry), 'ui/plan.mjs', 'the first file is the entry');
  assert.deepEqual(
    plan.files.map(pathOf).toSorted(),
    ['ui/draft-a.mjs', 'ui/draft-b.mjs', 'ui/plan.mjs', 'ui/plan/x.mjs', 'ui/plan/y.mjs'],
    'a file, a folder and a glob each give their tracked files',
  );
  assert.equal(pathOf(server.entry), 'ui/routes.mjs');
  assert.deepEqual(
    engine.areas.map((area) => [area.name, area.files.map(pathOf)]),
    [['Core', ['core/a.mjs']]],
  );
  assert.ok(purposesOf(map, 'ui/plan.mjs').includes('the plan view'), 'the text in brackets after a path');
  assert.ok(purposesOf(map, 'ui/api.mjs').includes('what other parts call'));
});

test('the map doc: a tracked file in no area is unmapped', () => {
  assert.deepEqual(readMap(MAP, TRACKED).unmapped, ['lost/z.mjs']);
  assert.deepEqual(
    readMap(
      MAP,
      TRACKED.filter((file) => file !== 'lost/z.mjs'),
    ).unmapped,
    [],
  );
});

const STORIES = `# Stories

What the app is for, as the user sees it.

## The Web UI

Part: Swarm and Web UI

### Start a run from the Plan view

The owner presses Start and the swarm runs the tickets.

1. The owner presses Start. \`ui/plan.mjs\` Frame: The Plan view with the Start button
2. The server starts the swarm. \`ui/routes.mjs\`

### Share a feature

The owner sends a link to a feature.

## The command line

Part: Engine

### Check the repo

The owner runs the health checks.

1. The owner types delamain health. \`core/a.mjs\` Frame: The list of checks
`;

test('the stories doc: ## is a surface, ### a story, a numbered list its steps', () => {
  const { surfaces } = readStories(STORIES);
  assert.deepEqual(
    surfaces.map((surface) => surface.name),
    ['The Web UI', 'The command line'],
  );
  assert.deepEqual(
    surfaces.map((surface) => surface.stories.map((story) => story.name)),
    [['Start a run from the Plan view', 'Share a feature'], ['Check the repo']],
  );
  const [start, share] = surfaces[0].stories;
  assert.match(start.text, /The owner presses Start and the swarm runs the tickets/u);
  assert.deepEqual(
    start.steps.map((step) => [step.n, step.file]),
    [
      [1, 'ui/plan.mjs'],
      [2, 'ui/routes.mjs'],
    ],
  );
  const [first, second] = start.steps;
  assert.match(first.text, /^The owner presses Start/u);
  assert.ok(!first.text.includes('Frame'), `the caption is no part of the step text: ${first.text}`);
  assert.match(first.frame, /^The Plan view with the Start button/u);
  assert.ok(!second.frame, 'a step with no Frame: has no frame');
  assert.deepEqual(share.steps, [], 'a story with no steps is valid');
  assert.match(surfaces[1].stories[0].steps[0].frame, /^The list of checks/u);
  const ids = surfaces.flatMap((surface) => surface.stories.map((story) => story.id));
  assert.ok(
    ids.every((id) => typeof id === 'string' && id.length > 0),
    `ids: ${ids}`,
  );
  assert.equal(new Set(ids).size, ids.length, 'each story has its own id');
});

const SMALL_MAP = `# Map

## Swarm

Runs the tickets of a feature. Surface: delamain swarm

Interface: \`swarm/api.mjs\`

- **Run tickets**: Runs one Ticket at a time. \`swarm/run.mjs\` (the run loop), \`swarm/api.mjs\`
- **Board**: Reads the board. \`swarm/board/\`

## Engine

Computes numbers.

- **Math**: Adds numbers. \`engine/*.mjs\`
`;

const SMALL_STORIES = `# Stories

## On the command line

Part: Swarm

### Run a feature

The owner runs the swarm on a feature.

1. The owner types delamain swarm. \`swarm/api.mjs\` Frame: The terminal with the first ticket
2. The run loop picks a ticket. \`swarm/run.mjs\`

### Undo a run

The owner takes back a run.
`;

const SMALL_GLOSSARY = `# Glossary

## Language

**Swarm**:
A coordinated run of the child issues of a parent.
_Avoid_: Batch

**Ticket**:
A child issue on the board.

**Ladder**:
The tiers of models.
`;

const SMALL = {
  'docs/MAP.md': SMALL_MAP,
  'docs/STORIES.md': SMALL_STORIES,
  'GLOSSARY.md': SMALL_GLOSSARY,
  'swarm/run.mjs': code(3),
  'swarm/api.mjs': code(2),
  'swarm/board/read.mjs': code(4),
  'engine/add.mjs': code(5),
  'engine/mul.mjs': code(1),
  'stray/lost.mjs': code(2),
};

test('the snapshot of a repo with a map doc has the HEAD, the parts, the areas and each file with its lines', async (t) => {
  const root = repoOf(t, SMALL);
  const snapshot = await architectureOf(root, { exec });
  assert.equal(snapshot.sha, git(root, 'rev-parse', 'main'));
  const names = snapshot.parts.map((part) => part.name);
  assert.deepEqual(names.slice(0, 2), ['Swarm', 'Engine'], 'the parts in the order of the map doc');
  const lines = {
    'swarm/run.mjs': 3,
    'swarm/api.mjs': 2,
    'swarm/board/read.mjs': 4,
    'engine/add.mjs': 5,
    'engine/mul.mjs': 1,
    'stray/lost.mjs': 2,
  };
  for (const [file, n] of Object.entries(lines)) {
    assert.equal(fileRow(snapshot, file)?.lines, n, `the lines of ${file}`);
  }
  const part = (name) => snapshot.parts.find((p) => p.name === name);
  const area = (name) => snapshot.areas.find((a) => a.name === name);
  assert.equal(part('Swarm').lines, 9, 'a part is the lines of its files');
  assert.equal(part('Engine').lines, 6);
  assert.equal(area('Run tickets').lines, 5, 'an area is the lines of its files');
  assert.equal(area('Board').lines, 4);
  assert.equal(area('Math').lines, 6);
});

test('the snapshot holds the threat model, the ways in and the build files', async (t) => {
  const files = {
    'app/server.py': 'import socket\n\ns = socket.socket()\ns.bind(("", 80))\n',
    'pyproject.toml': '[project]\nname = "x"\n',
  };
  const none = await architectureOf(repoOf(t, files), { exec });
  assert.equal(none.threatModel.state, 'none');
  assert.deepEqual(
    none.ways.found.map((one) => [one.way, one.file, one.lines]),
    [['port', 'app/server.py', [4]]],
  );
  assert.deepEqual(none.build, ['pyproject.toml']);
  const broken = await architectureOf(repoOf(t, { ...files, 'docs/agents/threat-model.json': '{' }), { exec });
  assert.equal(broken.threatModel.state, 'broken');
  assert.equal(broken.security[0].kind, 'threat-model');
});

test('a file in no area is in the part Not on the map and is a finding', async (t) => {
  const root = repoOf(t, SMALL);
  const snapshot = await architectureOf(root, { exec });
  const lost = snapshot.parts.find((part) => part.name === 'Not on the map');
  assert.ok(lost, `parts: ${snapshot.parts.map((part) => part.name)}`);
  const inLost =
    JSON.stringify(lost).includes('stray/lost.mjs') ||
    fileRow(snapshot, 'stray/lost.mjs')?.part === 'Not on the map' ||
    snapshot.areas.some((a) => a.part === 'Not on the map' && JSON.stringify(a).includes('stray/lost.mjs'));
  assert.ok(inLost, 'stray/lost.mjs is in Not on the map');
  assert.ok(!JSON.stringify(snapshot.parts.find((p) => p.name === 'Swarm')).includes('stray/lost.mjs'));
  const sentences = snapshot.findings.map(sentence);
  assert.ok(
    sentences.some((text) => text.includes('stray/lost.mjs')),
    `a finding names the file: ${sentences}`,
  );
  assert.ok(!sentences.some((text) => /write the map/iu.test(text)), 'a repo with a map doc is not told to write it');
});

test('the snapshot holds the stories of the stories doc, also one with no steps', async (t) => {
  const root = repoOf(t, SMALL);
  const snapshot = await architectureOf(root, { exec });
  const text = JSON.stringify(snapshot.stories);
  for (const name of ['Run a feature', 'Undo a run', 'swarm/api.mjs', 'The terminal with the first ticket']) {
    assert.ok(text.includes(name), `the stories hold ${name}`);
  }
});

test('a glossary term is attached to a part or area that is named by it or whose purpose uses it', async (t) => {
  const root = repoOf(t, SMALL);
  const snapshot = await architectureOf(root, { exec });
  assert.ok(termsOf(snapshot, 'Swarm').has('Swarm'), 'the part named by a term');
  assert.ok(termsOf(snapshot, 'Run tickets').has('Ticket'), 'the area whose purpose uses a term');
  assert.deepEqual([...termsOf(snapshot, 'Engine')], [], 'a part with no term in its name or purpose');
  assert.deepEqual([...termsOf(snapshot, 'Math')], []);
  for (const name of ['Swarm', 'Run tickets', 'Board', 'Engine', 'Math']) {
    assert.ok(!termsOf(snapshot, name).has('Ladder'), `Ladder is used by no place, not even ${name}`);
  }
});

test('with no map doc the parts are the top folders and the first finding says to write the map', async (t) => {
  const root = repoOf(t, { 'alpha/a.mjs': code(2), 'alpha/deep/b.mjs': code(3), 'beta/c.mjs': code(4) });
  const snapshot = await architectureOf(root, { exec });
  const names = snapshot.parts.map((part) => part.name.replace(/\/$/u, ''));
  assert.ok(names.includes('alpha') && names.includes('beta'), `parts: ${names}`);
  assert.equal(fileRow(snapshot, 'alpha/deep/b.mjs')?.lines, 3);
  assert.ok(snapshot.findings.length > 0, 'a finding');
  const first = sentence(snapshot.findings[0]);
  assert.match(first, /writ/iu, `the first finding: ${first}`);
  assert.match(first, /map/iu, `the first finding: ${first}`);
});

test('the fixture repo: the snapshot of its HEAD, with a file not on the map and a story with no path', async (t) => {
  const { root, sha } = await fixture(t);
  const snapshot = await architectureOf(root, { exec });
  assert.equal(snapshot.sha, sha);
  assert.ok(snapshot.parts.length > 1);
  assert.ok(snapshot.files.length > 0);
  for (const row of snapshot.files) {
    assert.equal(typeof row.lines, 'number', `the lines of ${pathOf(row)}`);
  }
  assert.ok(snapshot.parts.some((part) => part.name === 'Not on the map'));
  assert.ok(snapshot.findings.length > 0);
  assert.ok(JSON.stringify(snapshot.stories).length > 2, 'the stories of the fixture');
  assert.ok(!snapshot.findings.map(sentence).some((text) => /write the map/iu.test(text)));
});

test('recordQuality writes architecture.json with the last HEAD only', async (t) => {
  const { root, sha } = await fixture(t);
  const file = path.join(root, '.claude', 'swarm', 'architecture.json');
  const record = (at) => recordQuality({ root, dir: root, sha: at, exec, now: Date.now });
  await record(sha);
  assert.ok(existsSync(file), 'architecture.json is written');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).sha, sha);

  writeFileSync(path.join(root, 'added-later.mjs'), code(2));
  git(root, 'add', '--', 'added-later.mjs');
  git(root, 'commit', '-q', '--no-verify', '-m', 'one more file');
  const next = git(root, 'rev-parse', 'HEAD');
  await record(next);
  const text = readFileSync(file, 'utf8');
  assert.equal(JSON.parse(text).sha, next, 'the new HEAD overwrites the old');
  assert.ok(!text.includes(sha), 'the old HEAD is gone');
});

test('an ADR records the local architecture record', () => {
  const adr = path.join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    '..',
    'docs',
    'adr',
    '0007-local-architecture-record.md',
  );
  assert.ok(existsSync(adr), 'docs/adr/0007-local-architecture-record.md');
  assert.match(readFileSync(adr, 'utf8'), /local/iu);
});

const lostPart = (snapshot) => snapshot.parts.find((part) => part.name === 'Not on the map');

test('a test file beside a mapped file is in the part and area of that file, and is no use around', async (t) => {
  const files = {
    ...SMALL,
    'swarm/run.test.mjs': "import { v0 } from './run.mjs';\nexport const t = v0;\n",
    'swarm/run.e2e.test.mjs': code(1),
  };
  delete files['stray/lost.mjs'];
  const snapshot = await architectureOf(repoOf(t, files), { exec });
  for (const file of ['swarm/run.test.mjs', 'swarm/run.e2e.test.mjs']) {
    const row = fileRow(snapshot, file);
    assert.deepEqual([row?.part, row?.area], ['Swarm', 'Run tickets'], file);
    assert.ok(snapshot.areas.find((area) => area.name === 'Run tickets').files.includes(file), file);
  }
  assert.ok(!lostPart(snapshot), 'nothing is left off the map');
  assert.ok(!snapshot.findings.map(sentence).some((text) => text.includes('.test.mjs')), 'no finding names a test');
  assert.deepEqual(
    snapshot.uses.filter((use) => use.around),
    [],
  );
});

test('the files not on the map give one finding with all of them as places', async (t) => {
  const stray = ['other/more.mjs', 'stray/also.mjs', 'stray/lost.mjs'];
  const root = repoOf(t, { ...SMALL, 'other/more.mjs': code(1), 'stray/also.mjs': code(1) });
  const snapshot = await architectureOf(root, { exec });
  const found = snapshot.findings.filter((one) => stray.some((file) => sentence(one).includes(file)));
  assert.equal(found.length, 1, `one finding: ${found.map(sentence)}`);
  assert.deepEqual((found[0].files ?? found[0].places).toSorted(), stray);
});

const REPO = path.join(import.meta.dirname, '..', '..', '..', '..');
let ownSnapshot;
const thisRepo = () => (ownSnapshot ??= architectureOf(REPO, { exec, sha: git(REPO, 'rev-parse', 'HEAD') }));

test('this repo: the parts with an Interface: line have interface files and names', async () => {
  const snapshot = await thisRepo();
  const face = (name) => snapshot.interfaces.find((one) => one.part === name);
  for (const name of ['Web UI pages', 'Board', 'Health checks', 'Runner', 'Providers']) {
    assert.ok(face(name).files.length > 0, `the interface files of ${name}`);
    assert.ok(face(name).names.length > 0, `the interface names of ${name}`);
  }
});

test('this repo: uses go both through and around an interface', async () => {
  const { uses } = await thisRepo();
  assert.ok(
    uses.some((use) => use.around),
    'a use around',
  );
  assert.ok(
    uses.some((use) => !use.around && !use.noInterface),
    'a use through',
  );
});

test('this repo: no test is off the map unless its file is, and the unmapped files give one finding', async () => {
  const snapshot = await thisRepo();
  const off = snapshot.files.filter((row) => row.part === 'Not on the map').map(pathOf);
  const tests = off.filter((file) => {
    const tested = file.replace(/(?:\.e2e)?\.test(?=\.[^./]+$)/u, '');
    return tested !== file && !off.includes(tested);
  });
  assert.deepEqual(tests, []);
  const found = snapshot.findings.filter((one) => one.parts?.includes('Not on the map') && one.id?.startsWith('map:'));
  assert.equal(found.length, off.length > 0 ? 1 : 0);
});

test('a snapshot kept by an older reader is read again, and one of this reader is kept', async (t) => {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const first = await recordArchitecture({ root: repo.root, exec });
  assert.equal(first.reader, READER);
  assert.ok(first.files.length > 0);
  writeArchitecture(repo.root, { ...first, files: [], reader: 'older' });
  const again = await recordArchitecture({ root: repo.root, exec });
  assert.equal(again.files.length, first.files.length);
  writeArchitecture(repo.root, { ...again, files: [] });
  assert.deepEqual((await recordArchitecture({ root: repo.root, exec })).files, []);
});

test('the empty map that setup wrote is no map, so the page still offers to write one', async (t) => {
  const root = repoOf(t, {
    'docs/MAP.md': `# Repository Map\n\n## Features\n\n${MAP_PLACEHOLDER}\n\n## Agent Docs\n\n- \`docs/agents/domain.md\`\n`,
    'docs/agents/domain.md': '# Domain\n',
    'engine/add.mjs': code(5),
  });
  const { findings, parts } = await architectureOf(root, { exec });
  assert.ok(findings.some((one) => one.kind === 'no-map'));
  assert.deepEqual(
    parts.map((part) => part.name),
    ['engine'],
  );
});
