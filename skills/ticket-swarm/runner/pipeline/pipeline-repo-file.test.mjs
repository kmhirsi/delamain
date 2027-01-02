import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defaultPipeline, listUnits, loadPipeline, validatePipeline } from './pipeline.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const FILE = path.join(ROOT, 'docs', 'agents', 'pipeline.json');

const boardSwarm = () => JSON.parse(readFileSync(path.join(ROOT, 'docs', 'agents', 'board.json'), 'utf8')).swarm;

const withoutProfiles = (pipeline) => {
  const { profiles: _profiles, ...rest } = pipeline;
  return rest;
};

const rest = (p) => ({ ...withoutProfiles(p), stages: p.stages.filter((s) => s.kind !== 'gates') });

test('the repo has a pipeline file at docs/agents/pipeline.json with version 1', () => {
  assert.equal(existsSync(FILE), true);
  const raw = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.equal(raw.version, 1);
});

test('the file leaves out rerun, splitAbove and ladder, so board.json still supplies them', () => {
  const raw = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.equal('ladder' in raw, false);
  for (const stage of raw.stages) {
    assert.equal('rerun' in stage, false, `stage ${stage.id} has rerun`);
    assert.equal('splitAbove' in stage, false, `stage ${stage.id} has splitAbove`);
  }
});

test('the two gate stages run exactly the ticket checks of board.json', () => {
  const sw = boardSwarm();
  const commands = loadPipeline(ROOT, sw).stages.flatMap((s) => (s.kind === 'gates' ? s.commands : []));
  assert.deepEqual(commands.toSorted(), sw.ticketChecks.toSorted());
});

test('apart from the gate stages, the pipeline of the file equals the default of board.json', () => {
  const sw = boardSwarm();
  assert.deepEqual(rest(loadPipeline(ROOT, sw)), rest(defaultPipeline(sw)));
});

test('the stages are build, merge, gates, review, tests, land: the slow tests come after the review', () => {
  const { stages } = loadPipeline(ROOT);
  assert.deepEqual(
    stages.map((s) => [s.id, s.kind]),
    [
      ['build', 'work'],
      ['merge', 'merge'],
      ['gates', 'gates'],
      ['review', 'review'],
      ['tests', 'gates'],
      ['land', 'land'],
    ],
  );
  const [build, merge, , review] = stages;
  assert.deepEqual(
    build.agents.map((a) => [a.role, a.agent]),
    [
      ['coder', 'swarm-coder'],
      ['tester', 'swarm-tester'],
    ],
  );
  assert.deepEqual(merge.order, ['base', 'coder', 'tester']);
  assert.equal(merge.resolver, 'swarm-merger');
  assert.deepEqual(
    review.agents.map((a) => [a.role, a.agent]),
    [['reviewer', 'swarm-reviewer']],
  );
});

test('the file validates against the repo root, agent files included', () => {
  assert.deepEqual(validatePipeline(loadPipeline(ROOT), ROOT), []);
});

test('listUnits names the ui unit with its about', () => {
  const units = listUnits(ROOT);
  const ui = units.find((u) => u.name === 'ui');
  assert.ok(ui, 'no ui unit');
  assert.equal(typeof ui.about, 'string');
  assert.ok(ui.about.trim().length > 0);
});

test('profiles.ui adds a ui-review stage after review, run by swarm-ui-reviewer on tier2', () => {
  const { profiles } = loadPipeline(ROOT);
  const ui = profiles.ui;
  assert.ok(ui, 'no profiles.ui');
  assert.equal(ui.add.length, 1);
  const [entry] = ui.add;
  assert.equal(entry.after, 'review');
  assert.equal(entry.stage.id, 'ui-review');
  assert.equal(entry.stage.kind, 'review');
  assert.equal(entry.stage.fail, 'hard');
  assert.equal(ui.when, 'Mockup:');
  assert.deepEqual(entry.stage.back, { who: ['coder', 'tester'], recheck: 'from-failed' });
  assert.equal(entry.stage.agents.length, 1);
  const [agent] = entry.stage.agents;
  assert.equal(agent.agent, 'swarm-ui-reviewer');
  assert.equal(agent.model, 'tier2');
});

test('the ui unit is a unit of the file with no other keys that change the stages', () => {
  const ui = loadPipeline(ROOT).profiles.ui;
  for (const key of ['remove', 'drop', 'agents', 'stages', 'ladder', 'settings']) {
    assert.equal(key in ui, false, `ui has ${key}`);
  }
});
