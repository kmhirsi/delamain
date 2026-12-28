import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageFor } from '../../../../attacks/languages.mjs';
import {
  canAttack,
  boundsOf,
  codeLine,
  countWords,
  dockFiles,
  holesOf,
  keptThreats,
  lineAt,
  pathOf,
  pickOf,
  shieldsOf,
  threatLook,
  threatWorld,
  threatsOf,
  threatModelOf,
  tintsOf,
  wayTints,
  waysFor,
} from './codebase-threats.mjs';

const at = (file, line = null, problem = null) => ({ file, line, ...(problem ? { problem } : {}) });
const threat = (id, state, props = {}) => ({
  id,
  title: id,
  from: 'net',
  to: 'code',
  state,
  in: [],
  guard: null,
  problems: [],
  proof: [],
  ...props,
});

const OPEN = threat('open', 'open', { in: [at('src/run.mjs', 9)], from: 'net', to: 'code' });
const SAFE = threat('safe', 'guarded', {
  in: [at('src/run.mjs', 3), at('src/gone.mjs', null, 'src/gone.mjs is no longer here')],
  guard: at('src/check.mjs', 7),
  from: 'net',
  to: 'keys',
});
const KNOWN = threat('known', 'accepted', {
  in: [at('.github/workflows/ci.yml', 2)],
  guard: at('src/check.mjs', 1),
  from: 'dev',
  to: 'keys',
});

const MODEL = {
  state: 'draft',
  actors: [
    { id: 'net', name: 'The net' },
    { id: 'dev', name: 'A developer' },
  ],
  assets: [
    { id: 'code', name: 'Code' },
    { id: 'keys', name: 'Keys' },
  ],
  threats: [OPEN, SAFE, KNOWN],
  problems: [],
  digest: 'd',
  confirmedAt: null,
};
const way = (file, id, side, lines, dev = false) => ({ file, way: id, side, name: id, lines, ...(dev ? { dev } : {}) });
const WAYS = {
  found: [
    way('src/run.mjs', 'command', 'danger', [4]),
    way('src/run.mjs', 'port', 'in', [9, 12]),
    way('src/other.mjs', 'command', 'danger', [2]),
    way('tools/make.mjs', 'command', 'danger', [1], true),
    { ...way('src/other.mjs', 'env', 'in', [1]), quiet: true },
    { ...way('src/set.mjs', 'env', 'in', [7]), quiet: true },
    way('src/ask.mjs', 'out', 'out', [5]),
  ],
  unread: [{ ext: '.java', files: 3 }],
};
const SNAPSHOT = { threatModel: MODEL, ways: WAYS, build: ['package.json', 'src/run.mjs'] };

const only = (query) => threatsOf(MODEL.threats, pickOf(MODEL, query)).map((one) => one.id);

const files = (groups) => groups.map((group) => [group.id, group.rows.map((one) => one.file)]);

const onMap = (file) => file.startsWith('src/');

test('a threat runs through its ways in and then its guard, without a file that is gone', () => {
  assert.deepEqual(pathOf(SAFE), ['src/run.mjs', 'src/check.mjs']);
});

test('a file takes the worst state of its threats, and a shield stands on a guard that holds', () => {
  assert.deepEqual(
    [...tintsOf(MODEL.threats)],
    [
      ['src/run.mjs', 'open'],
      ['src/check.mjs', 'accepted'],
      ['.github/workflows/ci.yml', 'accepted'],
    ],
  );
  assert.deepEqual([...shieldsOf(MODEL.threats)], [['src/check.mjs', 'accepted']]);
  assert.deepEqual([...shieldsOf([{ ...SAFE, state: 'open' }])], []);
});

test('an actor, an asset or a threat keeps its own threats alone', () => {
  assert.deepEqual(only({}), ['open', 'safe', 'known']);
  assert.deepEqual(only({ who: 'net' }), ['open', 'safe']);
  assert.deepEqual(only({ who: 'keys' }), ['safe', 'known']);
  assert.deepEqual(only({ threat: 'known', who: 'net' }), ['known']);
  assert.deepEqual(only({ who: 'nobody' }), ['open', 'safe', 'known']);
});

test('what is unticked takes its threats with it', () => {
  assert.deepEqual(
    keptThreats(MODEL, new Set(['code', 'dev'])).map((one) => one.id),
    ['safe'],
  );
});

test('a file opens at the line of the picked threat, else at the line of its worst threat', () => {
  assert.equal(lineAt(MODEL.threats, 'src/run.mjs'), 9);
  assert.equal(lineAt(MODEL.threats, 'src/run.mjs', 'safe'), 3);
  assert.equal(lineAt(MODEL.threats, 'src/none.mjs'), null);
});

test('a file with no line of a threat opens at its first way in in the Security lens, at its top in another', () => {
  const bare = { ways: WAYS };
  assert.equal(codeLine(bare, 'src/other.mjs', { lens: 'security' }), 2);
  assert.equal(codeLine(bare, 'src/set.mjs', { lens: 'security' }), 7);
  assert.equal(codeLine(bare, 'src/other.mjs', {}), null);
  assert.equal(codeLine(SNAPSHOT, 'src/run.mjs', {}), 9);
  assert.equal(codeLine(SNAPSHOT, 'src/other.mjs', { lens: 'security' }), 2);
});

test('what was found is told apart: in the product, in no threat, in the tools', () => {
  const ways = waysFor(SNAPSHOT);
  assert.deepEqual(files(ways.product), [
    ['command', ['src/run.mjs', 'src/other.mjs']],
    ['port', ['src/run.mjs']],
    ['out', ['src/ask.mjs']],
  ]);
  assert.deepEqual(files(ways.quiet), [['env', ['src/other.mjs', 'src/set.mjs']]]);
  assert.deepEqual(files(ways.unnamed), [
    ['command', ['src/other.mjs']],
    ['out', ['src/ask.mjs']],
  ]);
  assert.deepEqual(files(ways.dev), [['command', ['tools/make.mjs']]]);
  assert.deepEqual(ways.unread, WAYS.unread);
  assert.deepEqual(
    [...wayTints(SNAPSHOT)],
    [
      ['src/run.mjs', 'in'],
      ['src/other.mjs', 'danger'],
      ['src/ask.mjs', 'out'],
    ],
  );
});

test('the head never calls a repo safe when nobody wrote or confirmed its model', () => {
  assert.equal(threatLook({}).none, 'No threat model yet');
  assert.equal(threatLook({ threatModel: { ...MODEL, state: 'broken' } }).none, 'Threat model broken');
  assert.deepEqual(threatLook(SNAPSHOT), {
    n: 1,
    tone: 'red',
    words: 'open threat · draft',
    none: 'No open threat · draft',
  });
  const calm = { ...MODEL, threats: [SAFE] };
  assert.equal(threatLook({ threatModel: calm }).tone, 'amber');
  assert.equal(threatLook({ threatModel: { ...calm, state: 'confirmed' } }).tone, null);
  assert.equal(countWords(MODEL.threats), '3 threats: 1 open, 1 accepted, 1 guarded');
});

test('the shelf holds the files of a threat that are not on the map, then the build files, each once', () => {
  assert.deepEqual(dockFiles(SNAPSHOT, MODEL.threats, onMap), ['.github/workflows/ci.yml', 'package.json']);
});

const FILE = { path: 'a.mjs', rect: { x: 30, y: 40, width: 10, height: 10 }, interface: true, around: true };
const WORLD = {
  parts: [
    {
      name: 'A',
      rect: { x: 20, y: 30, width: 100, height: 60 },
      areas: [{ name: 'a', files: [FILE] }],
      badges: ['ban'],
      tags: ['tag'],
    },
  ],
  fold: { rect: { x: 20, y: 200, width: 60, height: 20 } },
  tiers: [{ name: 'front' }, { name: 'outside' }],
  user: { x: 0, y: 0, width: 9, height: 9 },
  outside: [{ name: 'GitHub' }],
  wires: ['w'],
  pins: ['p'],
};

test('the map of threats keeps every file block and leaves out what the other lenses draw', () => {
  const world = threatWorld(WORLD);
  assert.equal(threatWorld(WORLD), world);
  assert.deepEqual(world.parts[0].areas[0].files[0].rect, FILE.rect);
  assert.equal(world.parts[0].areas[0].files[0].interface, false);
  assert.deepEqual([world.wires, world.pins, world.outside, world.user], [[], [], [], null]);
  assert.deepEqual(
    world.tiers.map((tier) => tier.name),
    ['front'],
  );
  assert.equal(FILE.interface, true);
  assert.deepEqual(boundsOf(world), { x: 20, y: 22, width: 100, height: 198 });
});

const HOLE = { id: 'h', state: 'open', file: 'src/deep.mjs', line: 5, problem: null };
const auditOf = (over = {}) => ({ safe: { findings: [{ ...HOLE, ...over }] } });
const withAudit = (audits) => ({
  threatModel: { state: 'confirmed', actors: [], assets: [], threats: [SAFE] },
  audits,
});

test('a guarded threat reads as open while an audit found a hole nobody decided on', () => {
  const [one] = threatModelOf(withAudit(auditOf())).threats;
  assert.deepEqual([one.state, one.doubted, holesOf(one).length], ['open', true, 1]);
  assert.deepEqual([...shieldsOf([one])], []);
  assert.equal(tintsOf([one]).get('src/deep.mjs'), 'open');
  assert.equal(lineAt([one], 'src/deep.mjs'), 5);
});

test('a finding the owner settled, or whose line is gone, gives the threat its state back', () => {
  for (const over of [{ state: 'dismissed' }, { state: 'accepted' }, { problem: 'gone' }]) {
    const [one] = threatModelOf(withAudit(auditOf(over))).threats;
    assert.deepEqual([one.state, holesOf(one)], ['guarded', []]);
  }
});

test('the model of one snapshot is the same object each time, so that a picked threat stays picked', () => {
  const snapshot = withAudit(auditOf());
  assert.equal(threatModelOf(snapshot), threatModelOf(snapshot));
  assert.notEqual(threatModelOf(snapshot), threatModelOf({ ...snapshot, audits: {} }));
  assert.equal(threatModelOf(withAudit({ gone: { findings: [] } })).threats[0], SAFE);
});

test('an attack belongs to its threat, and changes the model when only the attack changes', () => {
  const snapshot = { ...withAudit(null), attacks: { safe: { state: 'held', changed: [] } } };
  const [one] = threatModelOf(snapshot).threats;
  assert.deepEqual([one.state, one.attack.state], ['guarded', 'held']);
  const next = { ...snapshot, attacks: { safe: { state: 'broken', changed: [] } } };
  assert.equal(threatModelOf(next).threats[0].attack.state, 'broken');
});

test('the button to attack shows for every language that Delamain can run, and no other', () => {
  const names = 'a.js a.mjs a.cts a.tsx a.py a.go a.rs a.c a.h a.cc a.hpp a.inl a.rb a.java a.vue a.md a'.split(' ');
  for (const file of names) {
    assert.equal(canAttack({ guard: { file } }), languageFor(file) !== null, file);
  }
  assert.equal(canAttack({ guard: { file: 'a.js', problem: 'a.js is gone.' } }), false);
  assert.equal(canAttack({ guard: null }), false);
});
