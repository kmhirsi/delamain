import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { THREAT_DOC, confirmedText, readThreats, threatFindings } from './threat-model.mjs';
import { buildFilesOf } from './architecture-ways.mjs';

const REPO = path.join(import.meta.dirname, '..', '..', '..', '..');
const FILES = {
  'src/door.go': 'package door\n\nfunc open() {\n\tlisten()\n}\n',
  'src/lock.go': 'package door\n\nfunc check() {}\n',
  'src/lock_test.go': 'package door\n',
};
const treeOf = (files = FILES) => ({ has: (file) => file in files, textOf: (file) => files[file] });

const threat = (over = {}) => ({
  id: 'walk-in',
  title: 'Someone walks in',
  from: 'guest',
  to: 'safe',
  state: 'guarded',
  in: [{ file: 'src/door.go', line: 4, text: 'listen()' }],
  guard: { file: 'src/lock.go', line: 3, text: 'func check() {}' },
  why: 'Each guest is checked.',
  proof: [{ kind: 'tested', file: 'src/lock_test.go' }],
  ...over,
});

const model = (over = {}) => ({
  confirmed: null,
  actors: [
    { id: 'guest', name: 'A guest', does: 'rings' },
    { id: 'thief', name: 'A thief' },
  ],
  assets: [
    { id: 'safe', name: 'The safe' },
    { id: 'name', name: 'Your good name' },
  ],
  threats: [threat()],
  ...over,
});

const read = (value, files) => readThreats(JSON.stringify(value), treeOf(files));
const said = (value, files) => read(value, files).problems.map((one) => one.text);
const wrong = (over) => said(model({ threats: [threat(over)] }));
const ownText = (file) => readFileSync(path.join(REPO, file), 'utf8');
const inRepo = (file) => existsSync(path.join(REPO, file));

test('a repo with no file has no model, which is no finding and no clean bill of health', () => {
  const none = readThreats(null, treeOf());
  assert.equal(none.state, 'none');
  assert.deepEqual(none.threats, []);
  assert.deepEqual(threatFindings(none), []);
});

test('a model that nobody confirmed is a draft, with its places as they are in the code', () => {
  const draft = read(model());
  assert.equal(draft.state, 'draft');
  assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.threats[0].in, [{ file: 'src/door.go', line: 4 }]);
  assert.deepEqual(draft.threats[0].guard, { file: 'src/lock.go', line: 3 });
  assert.equal(draft.threats[0].proof[0].name, 'Tested');
});

test('a quoted line that moved is followed to the nearest match', () => {
  const moved = { ...FILES, 'src/door.go': `listen()\n${'\n'.repeat(20)}  listen()  // now here\n` };
  const at = (line) =>
    read(model({ threats: [threat({ in: [{ file: 'src/door.go', line, text: 'listen()' }] })] }), moved).threats[0]
      .in[0].line;
  assert.equal(at(4), 1);
  assert.equal(at(18), 22);
});

test('a place that no longer exists is named, with its file and what is wrong', () => {
  const way = (place) => said(model({ threats: [threat({ in: [place] })] }));
  assert.deepEqual(way({ file: 'src/gone.go', line: 1 }), ['Way in: src/gone.go is gone.']);
  assert.deepEqual(way({ file: 'src/door.go', line: 40 }), [
    'Way in: src/door.go has 5 lines, and the model names line 40.',
  ]);
  assert.deepEqual(way({ file: 'src/door.go', line: 4, text: 'serve()' }), [
    'Way in: src/door.go no longer has the line "serve()".',
  ]);
  assert.deepEqual(way({ file: 'src/door.go', line: 5 }), []);
  assert.deepEqual(said(model({ threats: [threat({ proof: [{ kind: 'attacked', file: 'src/no_test.go' }] })] })), [
    'Proof: src/no_test.go is gone.',
  ]);
});

test('a threat whose guard is gone is open again', () => {
  const { 'src/lock.go': _, ...left } = FILES;
  const [one] = read(model(), left).threats;
  assert.deepEqual([one.state, one.was], ['open', 'guarded']);
  const [finding] = threatFindings(read(model(), left));
  assert.deepEqual([finding.kind, finding.lens], ['threat-model', 'security']);
  assert.match(finding.text, /Someone walks in: Guard: src\/lock\.go is gone\./u);
});

test('a broken file draws no threat and names every error', () => {
  const broken = readThreats('{\n  "actors": [],\n  "assets": [\n}', treeOf());
  assert.equal(broken.state, 'broken');
  assert.match(broken.problems[0].text, new RegExp(`^${THREAT_DOC} is no JSON, line 4: `, 'u'));
  assert.deepEqual(said([]), ['The file must hold one object with "actors", "assets" and "threats".']);
  assert.deepEqual(said({ actors: [], threats: {} }), ['"assets" must be a list.', '"threats" must be a list.']);
  assert.equal(threatFindings(broken)[0].title, 'The threat model cannot be read');
});

test('each mistake in an entry has its own words', () => {
  assert.deepEqual(wrong({ from: 'ghost' }), ['Threat "walk-in" comes "from" "ghost", which is no actor.']);
  assert.deepEqual(wrong({ to: 'guest' }), ['Threat "walk-in" goes "to" "guest", which is no asset.']);
  assert.deepEqual(wrong({ state: 'fine' }), ['Threat "walk-in" needs a "state": open, accepted or guarded.']);
  assert.deepEqual(wrong({ guard: null }), ['Threat "walk-in" is guarded and names no "guard".']);
  assert.deepEqual(wrong({ state: 'accepted' }), ['Threat "walk-in" is accepted and gives no reason in "accepted".']);
  assert.deepEqual(wrong({ accepted: 'why not' }), [
    'Threat "walk-in" gives a reason in "accepted" and is not accepted.',
  ]);
  assert.deepEqual(wrong({ in: [] }), ['Threat "walk-in" needs at least one way "in", each with a "file".']);
  assert.deepEqual(wrong({ in: [{ file: 'src/door.go', line: 0 }] }), [
    'A way in of threat "walk-in" has a "line" that is no line number: 0.',
  ]);
  assert.deepEqual(wrong({ proof: [{ kind: 'hoped' }] }), [
    'A proof of threat "walk-in" needs a "kind": tested, attacked, verified or proven.',
  ]);
  assert.deepEqual(wrong({ proof: [{ kind: 'tested' }] }), [
    'A proof of threat "walk-in" needs the "file" that shows it.',
  ]);
  assert.match(wrong({ gaurd: null })[0], /has a field "gaurd" that is not known/u);
});

test('ids are there, well formed and used once', () => {
  assert.deepEqual(said(model({ threats: [threat(), threat()] })), [
    '"threats" has two entries with the id "walk-in".',
  ]);
  assert.match(said(model({ actors: [{ id: 'A guest', name: 'x' }], threats: [] }))[0], /^Entry 1 of "actors" needs/u);
  assert.match(
    said(model({ actors: [{ id: 'safe', name: 'x' }], threats: [] }))[0],
    /"safe" is the id of an actor and of an asset/u,
  );
});

test('Confirm marks the model as it was read, and a later change makes it a draft again', () => {
  const text = JSON.stringify(model());
  const { digest } = readThreats(text, treeOf());
  const written = confirmedText(text, { digest, at: '2026-12-27' });
  const confirmed = readThreats(written, treeOf());
  assert.deepEqual([confirmed.state, confirmed.confirmedAt], ['confirmed', '2026-12-27']);
  const change = (edit) => {
    const next = JSON.parse(written);
    edit(next.threats[0]);
    return readThreats(JSON.stringify(next), treeOf()).state;
  };
  assert.equal(
    change((one) => (one.state = 'open')),
    'changed',
  );
  assert.equal(
    change((one) => (one.in[0].line = 3)),
    'confirmed',
  );
});

test('Confirm takes out what the owner unticked, with its threats', () => {
  const text = JSON.stringify(model());
  const { digest } = readThreats(text, treeOf());
  const kept = readThreats(confirmedText(text, { digest, drop: ['safe', 'thief'], at: '2026-12-27' }), treeOf());
  assert.deepEqual(
    [kept.state, kept.actors.map((one) => one.id), kept.assets.map((one) => one.id), kept.threats],
    ['confirmed', ['guest'], ['name'], []],
  );
});

test('Confirm refuses a model that changed since it was read, and a broken one', () => {
  assert.throws(() => confirmedText(JSON.stringify(model()), { digest: 'old', at: 'x' }), /changed since you read it/u);
  assert.throws(() => confirmedText('{', { digest: 'old', at: 'x' }), /Mend it first/u);
});

test('the model of Delamain fits its code, and is a draft until the owner confirms it', () => {
  const own = readThreats(ownText(THREAT_DOC), { has: inRepo, textOf: ownText });
  assert.deepEqual(own.problems, []);
  assert.ok(['draft', 'confirmed', 'changed'].includes(own.state));
  assert.ok(own.threats.length > 0);
});

test('the build files of every language are found, and not those of fixtures', () => {
  const build = [
    '.github/workflows/ci.yml',
    'package-lock.json',
    'api/go.sum',
    'Cargo.lock',
    'pyproject.toml',
    'CMakeLists.txt',
    'proto/buf.yaml',
    'Dockerfile',
  ];
  const other = ['src/a.js', 'fixtures/x/package.json', 'node_modules/a/package.json', 'docs/ci.yml'];
  assert.deepEqual(buildFilesOf([...build, ...other]), build);
});
