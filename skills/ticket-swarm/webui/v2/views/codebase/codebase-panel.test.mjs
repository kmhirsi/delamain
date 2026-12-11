// `panelOf(snapshot, target)` (#235, SPEC 5.10): the rows of the panel of a file and of a part. The snapshot is the
// answer of the real `GET /codebase` on the architecture fixture repo with a quality record of its HEAD.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { makeArchitectureRepo } from '../../../../fixtures/architecture-harness.mjs';
import { pageRoutes } from '../../../server/webui-routes.mjs';
import { panelOf } from './codebase-panel.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const FILE = 'saves/format.mjs';
const NAMES = ['exportSave', 'loadSave', 'writeSave', 'writeRecord'];

let repo = null;
let api = null;
let snapshot = null;

before(async () => {
  repo = makeArchitectureRepo();
  const record = {
    sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo.root, encoding: 'utf8' }).trim(),
    at: '2026-05-15T10:00:00.000Z',
    grade: 'B',
    ratio: 0.08,
    coverageGrade: 'C',
    note: '',
    files: [
      {
        file: FILE,
        grade: 'C',
        ratio: 0.15,
        minutes: 30,
        lines: 2,
        issues: [{ check: 'return-statements', line: 12, value: 6, threshold: 4 }],
        churn: 4,
        hotspot: 100,
        coverage: 0.43,
        coverageGrade: 'F',
      },
    ],
  };
  const history = path.join(repo.root, '.claude', 'swarm', 'quality.jsonl');
  mkdirSync(path.dirname(history), { recursive: true });
  writeFileSync(history, `${JSON.stringify(record)}\n`);
  const routes = pageRoutes({ root: repo.root, orch: {}, changed() {}, saved: async () => {} });
  api = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', done));
  const answer = await fetch(`http://127.0.0.1:${api.address().port}/codebase`);
  assert.equal(answer.status, 200);
  snapshot = await answer.json();
});

after(() => {
  api?.closeAllConnections();
  api?.close();
  repo?.cleanup();
});

/** Every object and array in `value` that holds, as its own value, a string with the word `word`. */
function holders(value, word, found = []) {
  if (value && typeof value === 'object') {
    const own = Object.values(value);
    if (own.some((one) => typeof one === 'string' && new RegExp(`\\b${word}\\b`, 'u').test(one))) {
      found.push(value);
    }
    for (const one of own) holders(one, word, found);
  }
  return found;
}

/** The rows of one name only, as text. */
const rowsOf = (rows, name) =>
  holders(rows, name)
    .map((row) => JSON.stringify(row))
    .filter((text) => NAMES.every((other) => other === name || !new RegExp(`\\b${other}\\b`, 'u').test(text)));

const markedAround = (text) => /"around":(?!false|null|0|""|\[\])|"[^"]*\baround\b[^"]*"(?!:)/iu.test(text);

void test('the rows of the interface part list each name with its relying parts and mark the around-use', () => {
  const rows = panelOf(snapshot, { part: 'Saves' });
  for (const name of NAMES) {
    assert.ok(rowsOf(rows, name).length > 0, `a row of ${name}`);
  }
  const load = rowsOf(rows, 'loadSave');
  assert.ok(
    load.some((text) => text.includes('Command line')),
    `loadSave: ${load}`,
  );
  assert.ok(!load.some((text) => markedAround(text)), `loadSave is taken through the interface: ${load}`);
  const record = rowsOf(rows, 'writeRecord');
  assert.ok(
    record.some((text) => text.includes('Web UI') && markedAround(text)),
    `writeRecord: ${record}`,
  );
});

void test('the rows of a file hold its grade, numbers and issues, and no time to fix', () => {
  const text = JSON.stringify(panelOf(snapshot, { file: FILE }));
  for (const word of [/coverage/iu, /fan[-_ ]?in/iu, /fan[-_ ]?out/iu, /depth/iu, /unused/iu, /commit/iu]) {
    assert.match(text, word);
  }
  assert.match(text, /"C"|grade C\b/iu);
  assert.match(text, /0\.43|43\s?%/u);
  assert.match(text, /return[- ]statements/iu);
  assert.match(text, /\b12\b/u);
  assert.doesNotMatch(text, /minutes|\d\s?min\b|to fix\b/iu);
});

void test('panelOf is pure: the same rows on each call, and the snapshot stays as it was', () => {
  const copy = structuredClone(snapshot);
  for (const target of [{ file: FILE }, { part: 'Saves' }]) {
    assert.deepEqual(panelOf(snapshot, target), panelOf(snapshot, target));
  }
  assert.deepEqual(snapshot, copy);
});

/** A snapshot with one system outside and one kind of data, as `GET /codebase` gives them. */
const OUTER = {
  files: [
    { path: 'core/board.mjs', part: 'Board' },
    { path: 'ui/server.mjs', part: 'Pages' },
  ],
  outside: [
    {
      name: 'GitHub',
      purpose: 'the issues of a repo.',
      commands: ['gh'],
      packages: [],
      users: [
        { part: 'Board', files: ['core/board.mjs'] },
        { part: 'Pages', files: ['ui/server.mjs'] },
      ],
      operations: [
        { name: 'issue view', kind: 'read', files: ['core/board.mjs'] },
        { name: 'issue edit', kind: 'change', files: [] },
        { name: 'pr merge', kind: 'hard', files: ['core/board.mjs'] },
        { name: 'issue close', kind: null, files: ['ui/server.mjs'] },
      ],
      door: 'Board',
      brings: 'the text of issues, which anyone can write',
    },
  ],
  data: [
    {
      kind: 'Docs',
      lines: 50,
      files: [
        { path: 'docs/alone.md', lines: 10, part: null, readers: [] },
        { path: 'docs/rules.md', lines: 40, part: null, readers: ['core/board.mjs'] },
      ],
      readers: [{ part: 'Board', files: ['core/board.mjs'], reads: ['docs/rules.md'] }],
    },
  ],
};

void test('the panel of a system outside has who reaches it, what it brings in and each operation by kind', () => {
  const panel = panelOf(OUTER, { outside: 'GitHub' });
  assert.equal(panel.kind, 'outside');
  assert.equal(panel.title, 'GitHub');
  assert.match(panel.place, /Command gh/u);
  assert.deepEqual(
    panel.sections.map((one) => one.title),
    ['Reached by', 'Brings in', 'Reads', 'Changes', 'Hard to undo', 'Not in the map doc'],
  );
  const rowsIn = (title) => panel.sections.find((one) => one.title === title).rows;
  assert.deepEqual(
    rowsIn('Reached by').map((row) => row.name),
    ['Board', 'Pages'],
  );
  assert.match(rowsIn('Reads')[0].text, /Board/u);
  assert.equal(rowsIn('Changes')[0].text, 'No code was found that runs it');
  assert.equal(rowsIn('Hard to undo')[0].code, 'pr merge');
  assert.equal(rowsIn('Not in the map doc')[0].code, 'issue close');
  const flags = panel.flags.join(' | ');
  assert.match(flags, /1 part reach(?:es)? it around its door, Board/u);
  assert.match(flags, /hard to undo/u);
  assert.match(flags, /does not write/u);
  assert.match(flags, /does not name/u);
});

void test('the panel of a kind of data lists the parts that name it, then its files, those named first', () => {
  const panel = panelOf(OUTER, { data: 'Docs' });
  assert.equal(panel.kind, 'data');
  assert.equal(panel.title, 'Docs');
  const [readers, files] = panel.sections;
  assert.deepEqual(
    readers.rows.map((row) => row.name),
    ['Board'],
  );
  assert.deepEqual(
    files.rows.map((row) => row.code),
    ['docs/rules.md', 'docs/alone.md'],
  );
  assert.equal(files.rows[1].text, 'No code names it');
  assert.match(JSON.stringify(panel.numbers), /1 of 2/u);
});

void test('a system or a kind of data that the snapshot lacks has no panel', () => {
  assert.equal(panelOf(OUTER, { outside: 'Database' }), null);
  assert.equal(panelOf(OUTER, { data: 'Config' }), null);
});
