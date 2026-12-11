// The unit edits of the Agents view (#211): an edit made with a unit picked becomes that unit's diff in
// `profiles`, and the base `stages` stay. `docs/PIPELINE.md` 3.4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PIPELINE } from '../../../../runner/pipeline/pipeline.mjs';
// A namespace import: a missing export then fails its own test, not the whole file.
import * as draftModule from './pipeline-draft.mjs';

const ABOUT = 'Screens that a person looks at';
const UI_REVIEW = { id: 'ui-review', kind: 'review', agents: [{ role: 'eyes', agent: 'ui-reviewer' }], fail: 'hard' };

const stageOf = (p, id) => p.stages.find((s) => s.id === id);

/** The default pipeline with two reviewers and the unit `ui`, which has `changes`. */
function pipelineWith(changes = {}) {
  const p = structuredClone(DEFAULT_PIPELINE);
  stageOf(p, 'review').agents.push({ role: 'second', agent: 'swarm-reviewer' });
  p.profiles = { ui: { about: ABOUT, ...changes } };
  return p;
}

// ---- The model ----

/** `value` as text, also when it holds a Map or a Set. */
const asText = (value) =>
  JSON.stringify(value, (_, v) => (v instanceof Map || v instanceof Set ? [...v] : v)) ?? 'undefined';

const CHANGES = {
  add: [{ after: 'review', stage: UI_REVIEW }],
  drop: ['gates'],
  agents: { review: [{ role: 'extra', agent: 'ui-reviewer' }] },
  stages: { review: { splitAbove: 77 } },
};

void test('unitFlow gives the resolved stages of the unit', () => {
  const p = pipelineWith(CHANGES);
  const before = structuredClone(p);
  const { stages } = draftModule.unitFlow(p, 'ui');
  const ids = stages.map((s) => s.id).filter((id) => id !== 'gates');
  assert.deepEqual(ids, ['build', 'merge', 'review', 'ui-review', 'land']);
  const review = stages.find((s) => s.id === 'review');
  assert.equal(review.splitAbove, 77);
  assert.ok(review.agents.some((a) => a.role === 'extra'));
  assert.deepEqual(p, before, 'the pipeline does not change');
});

void test('unitFlow marks what the unit adds and drops', () => {
  const p = pipelineWith(CHANGES);
  p.profiles.plain = { about: 'No change' };
  const changed = asText(draftModule.unitFlow(p, 'ui').marks);
  const plain = asText(draftModule.unitFlow(p, 'plain').marks);
  assert.notEqual(changed, 'undefined');
  assert.notEqual(changed, plain);
});

/** The unit `ui` after `edit`; the base stages and the given pipeline must stay as they were. */
function diffOf(edit) {
  const p = pipelineWith();
  const before = structuredClone(p);
  const out = draftModule.unitEdit(p, 'ui', edit);
  assert.deepEqual(out.stages, before.stages, 'the base stages do not change');
  assert.deepEqual(p, before, 'the given pipeline does not change');
  const { about, ...diff } = out.profiles.ui;
  assert.equal(about, ABOUT);
  return diff;
}

void test('unitEdit writes an added stage as add', () => {
  const diff = diffOf({ op: 'addStage', kind: 'review' });
  assert.deepEqual(Object.keys(diff), ['add']);
  assert.equal(diff.add.length, 1);
  assert.equal(diff.add[0].after, 'review');
  assert.equal(diff.add[0].stage.kind, 'review');
});

void test('unitEdit writes a removed base stage as drop', () => {
  assert.deepEqual(diffOf({ op: 'removeStage', id: 'gates' }), { drop: ['gates'] });
});

void test('unitEdit writes an added agent as agents', () => {
  const diff = diffOf({ op: 'addAgent', stage: 'review' });
  assert.deepEqual(Object.keys(diff), ['agents']);
  assert.equal(diff.agents.review.length, 1);
  assert.ok(diff.agents.review[0].role);
});

void test('unitEdit writes a removed base agent as remove', () => {
  assert.deepEqual(diffOf({ op: 'removeAgent', stage: 'review', role: 'second' }), { remove: ['second'] });
});

void test('unitEdit writes a changed setting as stages', () => {
  const diff = diffOf({ op: 'set', stage: 'review', key: 'splitAbove', value: 100 });
  assert.deepEqual(diff, { stages: { review: { splitAbove: 100 } } });
});
