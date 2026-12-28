import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ALL_OPEN,
  KINDS,
  acceptedGroup,
  acceptedLine,
  batchSeedOf,
  filesOf,
  groupsOf,
  isHint,
  isHintOpen,
  isOpen,
  showsItself,
  traceOf,
  keptOf,
  keyOf,
  kindOf,
  seedOf,
  titleOf,
} from './codebase-findings.mjs';
import { seedIdea } from './health-quality.mjs';

const cycle = (name, weight) => ({
  id: `cycle:${name}`,
  kind: 'cycle',
  title: name,
  measure: `${weight} files`,
  weight,
  text: `${name} use each other in a ring.`,
  files: ['a/one.mjs', 'b/two.mjs'],
  parts: ['Saves'],
  at: { part: 'Saves', area: null },
});
const around = {
  id: 'around:Web UI->Saves',
  text: 'Web UI takes store from saves/store.mjs.',
  parts: ['Web UI', 'Saves'],
};
const story = {
  kind: 'story-step-broken',
  text: 'Story "Save a game", step 1 cannot reach step 2.',
  places: ['x.mjs'],
};

void test('the findings are groups by kind, in the order the kinds come, the heaviest row first', () => {
  const groups = groupsOf([around, cycle('A → B → A', 2), story, cycle('C → D → C', 9)]);
  assert.deepEqual(
    groups.map((one) => [one.kind, one.name, one.rows.length]),
    [
      ['around', 'Uses around an interface', 1],
      ['cycle', 'Cycles', 2],
      ['story-step-broken', 'Story gaps', 1],
    ],
  );
  assert.deepEqual(
    groups[1].rows.map((one) => one.title),
    ['C → D → C', 'A → B → A'],
  );
  assert.ok(groups.every((one) => one.why.length > 0));
});

void test('the kind of a finding is its own, or the head of its id', () => {
  assert.equal(kindOf(around), 'around');
  assert.equal(kindOf(story), 'story-step-broken');
  assert.equal(kindOf({ kind: 'not-on-the-map', text: '' }), 'map');
  assert.equal(kindOf({ text: 'x' }), 'other');
  assert.equal(groupsOf([{ text: 'x' }])[0].name, 'Other');
});

void test('a finding with no title has the head of its sentence', () => {
  assert.equal(titleOf(cycle('A → B → A', 1)), 'A → B → A');
  assert.equal(titleOf(around), around.text);
  const long = titleOf({ text: 'word '.repeat(40) });
  assert.ok(long.length <= 64 && long.endsWith('…'), long);
});

void test('the filter keeps the rows that hold each word, in the title, the sentence, a part or a name', () => {
  const list = [around, cycle('A → B → A', 2), { ...story, names: ['saveGame'] }];
  assert.deepEqual(
    groupsOf(list, 'saves ring').map((one) => one.kind),
    ['cycle'],
  );
  assert.deepEqual(
    groupsOf(list, 'SAVEGAME').map((one) => one.kind),
    ['story-step-broken'],
  );
  assert.deepEqual(groupsOf(list, 'no such word'), []);
});

void test('every group of a short list is open, and the first of a long one; a pick wins', () => {
  const short = groupsOf([around, story]);
  assert.ok(isOpen(short, 0) && isOpen(short, 1));
  const many = Array.from({ length: ALL_OPEN }, (_, at) => cycle(`ring ${at}`, at));
  const long = groupsOf([around, ...many]);
  assert.ok(isOpen(long, 0));
  assert.ok(!isOpen(long, 1));
  assert.ok(isOpen(long, 1, new Map([['cycle', true]])));
  assert.ok(!isOpen(long, 0, new Map([['around', false]])));
});

void test('the key of a finding is its id, or its kind and its sentence', () => {
  assert.equal(keyOf(around), around.id);
  assert.equal(keyOf(story), `story-step-broken\n${story.text}`);
});

void test('the seed of a fix has the place, the sentence, what the kind asks for and the files', () => {
  const one = cycle('A → B → A', 2);
  const seed = seedOf(one);
  assert.equal(seed.file, 'Saves');
  assert.equal(seed.skill, 'improve-codebase-architecture');
  assert.deepEqual(seed.issues.split('\n'), [one.text, KINDS.cycle[1], 'Files: a/one.mjs, b/two.mjs']);
  assert.equal(seedOf(story).file, 'x.mjs');
  assert.deepEqual(filesOf({ files: ['a'], places: ['a', 'b'] }), ['a', 'b']);
});

void test('the findings kept by a filter are the ones the groups show, in their order', () => {
  const rows = [cycle('A', 3), cycle('B', 9)];
  assert.deepEqual(
    keptOf(rows).map((one) => one.title),
    ['B', 'A'],
  );
  assert.deepEqual(keptOf(rows, 'nothing like it'), []);
});

void test('a set of findings is one seed, a line each with its id', () => {
  const seed = batchSeedOf([{ ...cycle('A', 3), ref: 'cycle:A' }, cycle('B', 9)], 'Saves');
  assert.equal(seed.file, 'Saves');
  assert.deepEqual(seed.issues.split('\n'), ['[cycle:A] A, 3 files', 'B, 9 files']);
});

const crowd = (n, more = {}) =>
  Array.from({ length: n }, (_, at) => ({ ...cycle(`Name of a cycle ${at}`, at), ref: `cycle:${at}`, ...more }));

void test('findings that do not fit are never dropped in silence: the idea says how many, and where all of them are', () => {
  const idea = seedIdea(batchSeedOf(crowd(900), 'the whole repo'));
  const lines = idea.split('\n').filter((line) => line.startsWith('- ['));
  const rest = 900 - lines.length;
  assert.ok(lines.length > 60, `${lines.length} lines`);
  assert.ok(
    idea.endsWith(`- and ${rest} more, 900 in all. The findings tool lists every one. Plan them too.`),
    idea.slice(-200),
  );
});

const lastOf = (narrow, more) => batchSeedOf(crowd(900, more), 'Saves', narrow).issues.split('\n').at(-1);

void test('the last line of a cut idea asks the tool for the same findings that the button counted', () => {
  assert.match(
    lastOf({ lens: 'quality' }, { severity: 'info' }),
    /lists every one \(lens "quality", hints on\)\. Plan/u,
  );
  assert.match(
    lastOf({ place: { part: 'Game', area: 'Saves' }, query: 'ring' }),
    /; keep those about Saves and with "ring"\./u,
  );
});

void test('an accepted finding is a row of its own beside the open rest, with its reason and its date', () => {
  const kept = { ...cycle('A', 3), accepted: { reason: 'Small and stable.', at: '2026-12-23' } };
  assert.notEqual(keyOf(kept), keyOf(cycle('A', 3)));
  assert.equal(acceptedLine(kept), 'Accepted on 2026-12-23: Small and stable.');
  assert.match(acceptedLine({ was: { reason: 'Old.', at: null } }), /grown since.*Old\./u);
  assert.equal(acceptedLine(cycle('A', 3)), null);
  assert.equal(acceptedGroup([kept], 'stable').rows.length, 1);
  assert.equal(acceptedGroup([kept], 'walrus').rows.length, 0);
  assert.equal(traceOf({ pairs: [['a', 'b']], accepted: kept.accepted }).kind, 'through');
});

void test('the idea of a plan tells the agent to sort the findings that have an id, and to accept none alone', () => {
  const idea = seedIdea({ ...batchSeedOf([{ ...cycle('A', 3), ref: 'cycle:A' }], 'Saves') });
  assert.match(idea, /accept_findings/u);
  assert.match(idea, /Accept nothing without my yes/u);
  assert.match(idea, /- \[cycle:A\] A, 3 files$/u);
  assert.doesNotMatch(seedIdea({ file: 'a.mjs', issues: 'Too long.' }), /accept_findings/u);
});

const group = (kind, n) => ({ kind, rows: Array.from({ length: n }, () => ({})) });

void test('a finding with nothing wrong is a hint, and hints are closed when they are many, but for the work of now', () => {
  assert.ok(isHint({ severity: 'info' }) && !isHint({ severity: 'warning' }));
  assert.ok(isHintOpen([group('pair', 3)], 0));
  const many = [group('pair', 60), group('work', 1)];
  assert.ok(!isHintOpen(many, 0) && isHintOpen(many, 1));
  assert.ok(isHintOpen(many, 0, new Map([['pair', true]])));
  assert.ok(!isHintOpen(many, 1, new Map([['work', false]])));
});

void test('a cycle and a rule break show their exact imports, any other finding its part', () => {
  const ring = [['a.mjs', 'b.mjs']];
  assert.deepEqual(traceOf({ ring, at: { part: 'A' } }), { ring, kind: 'ring' });
  assert.deepEqual(traceOf({ pairs: ring }), { ring, kind: 'forbidden' });
  assert.deepEqual(traceOf({ at: { part: 'A' } }), { part: 'A' });
  assert.deepEqual([traceOf({}), traceOf(null)], [null, null]);
  assert.deepEqual(
    [showsItself({ ring }), showsItself({ at: { part: 'A' } }), showsItself(null)],
    [true, false, false],
  );
});
