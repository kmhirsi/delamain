// A unit and an agent that only the run's base branch has: a sibling ticket landed them. The real runner and git.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BODY,
  DEFAULT_PIPELINE,
  N,
  OPTIONS,
  PASS,
  git,
  reviewRoles,
  rolesOf,
  setup,
} from '../../fixtures/pipeline-copy-harness.mjs';

/** The base branch gets the agent `swarm-demo` and a pipeline file whose unit `demo` adds its review. */
function landOnBase(root) {
  const p = structuredClone(DEFAULT_PIPELINE);
  const stage = { id: 'demo-review', kind: 'review', agents: [{ role: 'demo', agent: 'swarm-demo' }], fail: 'hard' };
  p.profiles = { demo: { add: [{ after: 'review', stage }] } };
  git(root, 'checkout', '-q', 'base');
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'agents', 'swarm-demo.md'), '---\nname: swarm-demo\n---\nfake\n');
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(p, null, 2));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'a sibling ticket adds the demo unit');
  git(root, 'checkout', '-q', 'main');
}

void test('a ticket runs a unit that only its base branch defines', OPTIONS, async (t) => {
  const s = setup(t, { body: `${BODY}\n\nUnit: demo` });
  s.hooks.answer = (run) => (run.role === 'demo' ? PASS : null);
  await s.runner().loop({ only: [] }); // the run starts before the sibling lands
  landOnBase(s.root);
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), ['coder', 'demo', 'reviewer', 'tester']);
  assert.deepEqual(reviewRoles(state.tickets[N].pipeline), ['reviewer', 'demo']);
  const log = readFileSync(path.join(s.dir, `${state.key}.log`), 'utf8');
  assert.match(log, /pipeline: unit demo from base/u);
  assert.doesNotMatch(log, /NEED unit/u);
});
