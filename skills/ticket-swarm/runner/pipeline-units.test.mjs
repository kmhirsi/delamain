import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_PIPELINE, validatePipeline } from './pipeline.mjs';
import { profileErrors, resolvePipeline, unitOf } from './pipeline-profiles.mjs';

const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer', 'swarm-optimizer'];

/** A temp folder with the swarm agent definitions. */
function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-units-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  for (const name of AGENTS) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `---\nname: ${name}\n---\n`);
  }
  return root;
}

const withUnits = (profiles) => ({ ...structuredClone(DEFAULT_PIPELINE), profiles });
const ticket = (body, labels = []) => ({ number: 1, body, labels });
const ids = (p) => p.stages.map((s) => s.id);
const kinds = (p) => p.stages.map((s) => s.kind);
const rolesOf = (p, id) => p.stages.find((s) => s.id === id).agents.map((a) => a.role);
const uiReview = { id: 'ui-review', kind: 'review', agents: [{ role: 'ui', agent: 'swarm-reviewer' }], fail: 'hard' };

/** The errors of the unit `x` in a pipeline whose units are `profiles`. */
function unitErrors(t, profiles) {
  const errors = validatePipeline(withUnits(profiles), tempRoot(t));
  for (const e of errors) {
    assert.equal(typeof e.field, 'string');
    assert.ok(e.message, 'each error has a message');
  }
  return errors.filter((e) => e.field.startsWith('profiles.x'));
}

function assertOneError(t, profiles, field) {
  const errors = unitErrors(t, profiles);
  assert.equal(errors.length, 1, JSON.stringify(errors));
  assert.match(errors[0].field, field);
}

void test('unitOf reads the Unit: line, else null', () => {
  assert.equal(unitOf(ticket('Do it.\n\nUnit: ui\n')), 'ui');
  assert.equal(unitOf(ticket('Unit: light')), 'light');
  assert.equal(unitOf(ticket('Do it.')), null);
  assert.equal(unitOf({}), null);
  assert.equal(unitOf(ticket('The Unit: ui is a word here.')), null);
});

void test('a file with none of the new keys resolves as before', () => {
  const p = withUnits({ small: { when: 'small', remove: ['tester'] } });
  const plain = resolvePipeline(p, ticket('Do it.'));
  assert.deepEqual(kinds(plain), kinds(DEFAULT_PIPELINE));
  assert.deepEqual(rolesOf(plain, 'build'), ['coder', 'tester']);
  assert.equal(plain.profile, undefined);
  assert.deepEqual(plain.ladder, DEFAULT_PIPELINE.ladder);
  const small = resolvePipeline(p, ticket('Do it.', [{ name: 'small' }]));
  assert.equal(small.profile, 'small');
  assert.deepEqual(rolesOf(small, 'build'), ['coder']);
  const none = resolvePipeline(p, ticket('Tests: none'));
  assert.equal(none.profile, 'no-tests');
  assert.deepEqual(rolesOf(none, 'build'), ['coder']);
});

void test('the default tester skips with Tests: none', () => {
  const tester = DEFAULT_PIPELINE.stages[0].agents.find((a) => a.role === 'tester');
  assert.equal(tester.skipWhen, 'Tests: none');
});

void test('Unit: ui picks ui even when an earlier unit matches by when', () => {
  const p = withUnits({
    light: { when: 'Area: webui', remove: ['tester'] },
    ui: { add: [{ after: 'review', stage: uiReview }] },
  });
  const r = resolvePipeline(p, ticket('Area: webui\nUnit: ui\n'));
  assert.equal(r.profile, 'ui');
  assert.deepEqual(rolesOf(r, 'build'), ['coder', 'tester']);
  assert.ok(ids(r).includes('ui-review'));
  const byWhen = resolvePipeline(p, ticket('Area: webui\n'));
  assert.equal(byWhen.profile, 'light');
});

void test('a unit with no when applies only through its Unit: line', () => {
  const p = withUnits({ ui: { about: 'Layout work', add: [{ after: 'review', stage: uiReview }] } });
  const plain = resolvePipeline(p, ticket('Do it.'));
  assert.equal(plain.profile, undefined);
  assert.ok(!ids(plain).includes('ui-review'));
});

void test('Unit: ui with Tests: none gives ui without the tester', () => {
  const p = withUnits({ ui: { add: [{ after: 'review', stage: uiReview }] } });
  const r = resolvePipeline(p, ticket('Unit: ui\nTests: none\n'));
  assert.equal(r.profile, 'ui');
  assert.deepEqual(rolesOf(r, 'build'), ['coder']);
  assert.ok(ids(r).includes('ui-review'));
  assert.ok(!r.stages.find((s) => s.kind === 'merge').order.includes('tester'));
});

void test('a Unit: line naming no unit sets unknownUnit and changes nothing else', () => {
  const p = withUnits({ ui: { add: [{ after: 'review', stage: uiReview }] } });
  const r = resolvePipeline(p, ticket('Unit: foo\n'));
  assert.equal(r.unknownUnit, 'foo');
  const { unknownUnit, ...rest } = r;
  assert.equal(unknownUnit, 'foo');
  assert.deepEqual(rest, p);
});

void test('drop removes a stage', () => {
  const r = resolvePipeline(withUnits({ x: { drop: ['gates'] } }), ticket('Unit: x'));
  assert.deepEqual(kinds(r), ['work', 'merge', 'review', 'land']);
});

void test('add inserts a stage after the named one', () => {
  const r = resolvePipeline(withUnits({ x: { add: [{ after: 'gates', stage: uiReview }] } }), ticket('Unit: x'));
  assert.deepEqual(ids(r), ['build', 'merge', 'gates', 'ui-review', 'review', 'land']);
});

void test('agents appends agents to a stage', () => {
  const extra = { role: 'ui', agent: 'swarm-reviewer', model: 'opus', effort: 'high' };
  const r = resolvePipeline(withUnits({ x: { agents: { review: [extra] } } }), ticket('Unit: x'));
  assert.deepEqual(rolesOf(r, 'review'), ['reviewer', 'ui']);
  assert.equal(r.stages.find((s) => s.id === 'review').agents[1].model, 'opus');
});

void test('ladder replaces only the keys it names', () => {
  const r = resolvePipeline(withUnits({ x: { ladder: { softFailsPerTier: 9 } } }), ticket('Unit: x'));
  assert.equal(r.ladder.softFailsPerTier, 9);
  assert.deepEqual(r.ladder.models, DEFAULT_PIPELINE.ladder.models);
  const plain = resolvePipeline(withUnits({ x: { ladder: { softFailsPerTier: 9 } } }), ticket('Do it.'));
  assert.deepEqual(plain.ladder, DEFAULT_PIPELINE.ladder);
});

void test('a unit applies drop, add, agents, stages, remove, skipWhen in order', () => {
  const unit = {
    drop: ['gates'],
    add: [{ after: 'review', stage: uiReview }],
    agents: {
      'ui-review': [
        { role: 'ui2', agent: 'swarm-reviewer', skipWhen: 'Skip: ui2' },
        { role: 'gone', agent: 'swarm-reviewer' },
      ],
    },
    stages: { 'ui-review': { splitAbove: 123 } },
    remove: ['gone'],
  };
  const r = resolvePipeline(withUnits({ x: unit }), ticket('Unit: x\nSkip: ui2\n'));
  assert.deepEqual(ids(r), ['build', 'merge', 'review', 'ui-review', 'land']);
  const added = r.stages.find((s) => s.id === 'ui-review');
  assert.equal(added.splitAbove, 123);
  assert.deepEqual(rolesOf(r, 'ui-review'), ['ui']);
  const kept = resolvePipeline(withUnits({ x: unit }), ticket('Unit: x\n'));
  assert.deepEqual(rolesOf(kept, 'ui-review'), ['ui', 'ui2']);
});

void test('resolving leaves the pipeline unchanged', () => {
  const p = withUnits({ x: { drop: ['gates'], agents: { review: [{ role: 'ui', agent: 'swarm-reviewer' }] } } });
  const before = structuredClone(p);
  resolvePipeline(p, ticket('Unit: x'));
  assert.deepEqual(p, before);
});

void test('valid units and agent model and effort pass the check', (t) => {
  const p = withUnits({
    ui: {
      about: 'Layout work',
      drop: ['gates'],
      add: [{ after: 'review', stage: uiReview }],
      agents: { build: [{ role: 'docs', agent: 'swarm-coder', owns: 'docs' }] },
      stages: { merge: { order: ['base', 'coder', 'tester', 'docs'] } },
      ladder: { softFailsPerTier: 3 },
    },
    light: { when: 'small', remove: ['tester'] },
  });
  p.stages[0].agents[0].model = 'sonnet';
  p.stages[0].agents[0].effort = 'xhigh';
  p.stages[3].agents[0].model = 'haiku';
  p.stages[3].agents[0].effort = 'medium';
  assert.deepEqual(validatePipeline(p, tempRoot(t)), []);
});

void test('a wrong agent model or effort is named', (t) => {
  for (const [key, value] of [
    ['model', 'gpt'],
    ['effort', 'low'],
  ]) {
    const p = withUnits({});
    p.stages[0].agents[0][key] = value;
    const errors = validatePipeline(p, tempRoot(t));
    assert.ok(
      errors.some((e) => new RegExp(String.raw`agents\[0\]\.${key}`, 'u').test(e.field)),
      JSON.stringify(errors),
    );
  }
});

void test('drop of a work, merge or land stage is one error on its field', (t) => {
  for (const id of ['build', 'merge', 'land']) {
    assertOneError(t, { x: { drop: [id] } }, /^profiles\.x\.drop\[0\]/u);
  }
});

void test('add of a work, merge or land stage is one error on its field', (t) => {
  const stages = [
    { id: 'build2', kind: 'work', agents: [{ role: 'w2', agent: 'swarm-coder', owns: 'source' }] },
    { id: 'merge2', kind: 'merge', order: ['base', 'coder', 'tester'], conflict: 'owner', resolver: 'swarm-merger' },
    { id: 'land2', kind: 'land' },
  ];
  for (const stage of stages) {
    assertOneError(t, { x: { add: [{ after: 'gates', stage }] } }, /^profiles\.x\.add\[0\]/u);
  }
});

void test('add after an id that does not exist is one error on after', (t) => {
  assertOneError(t, { x: { add: [{ after: 'nope', stage: uiReview }] } }, /^profiles\.x\.add\[0\]\.after$/u);
});

void test('an agents key on a merge, gates or land stage is one error on its field', (t) => {
  for (const id of ['merge', 'gates', 'land']) {
    const profiles = { x: { agents: { [id]: [{ role: 'extra', agent: 'swarm-reviewer' }] } } };
    assertOneError(t, profiles, new RegExp(String.raw`^profiles\.x\.agents\.${id}`, 'u'));
  }
});

void test('a unit that leaves no review stage is one error', (t) => {
  assertOneError(t, { x: { drop: ['review'] } }, /^profiles\.x/u);
});

void test('profileErrors names the field of a wrong unit', () => {
  const stages = structuredClone(DEFAULT_PIPELINE.stages);
  const errors = profileErrors({ x: { add: [{ after: 'nope', stage: uiReview }] } }, stages, () => []);
  assert.ok(
    errors.some((e) => e.field === 'profiles.x.add[0].after'),
    JSON.stringify(errors),
  );
  assert.deepEqual(
    profileErrors({ x: { about: 'ok', drop: ['gates'] } }, stages, () => []),
    [],
  );
});
