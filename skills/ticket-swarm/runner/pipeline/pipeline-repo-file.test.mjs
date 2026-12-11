// The pipeline file of this repo (docs/agents/pipeline.json), read from the repo root.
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

test('the repo has a pipeline file at docs/agents/pipeline.json with version 1', () => {
  assert.equal(existsSync(FILE), true);
  const raw = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.equal(raw.version, 1);
});

test('the file leaves out commands, rerun, splitAbove and ladder, so board.json still supplies them', () => {
  const raw = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.equal('ladder' in raw, false);
  for (const stage of raw.stages) {
    assert.equal('commands' in stage, false, `stage ${stage.id} has commands`);
    assert.equal('rerun' in stage, false, `stage ${stage.id} has rerun`);
    assert.equal('splitAbove' in stage, false, `stage ${stage.id} has splitAbove`);
  }
});

test('without profiles, the pipeline of the file equals the default of board.json', () => {
  const sw = boardSwarm();
  assert.deepEqual(withoutProfiles(loadPipeline(ROOT, sw)), withoutProfiles(defaultPipeline(sw)));
});

test('the stages are the built-in default: build, merge, gates, review, land', () => {
  const { stages } = loadPipeline(ROOT);
  assert.deepEqual(
    stages.map((s) => [s.id, s.kind]),
    [
      ['build', 'work'],
      ['merge', 'merge'],
      ['gates', 'gates'],
      ['review', 'review'],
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

test('profiles.ui adds a ui-review stage after review, run by swarm-ui-reviewer on sonnet', () => {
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
  assert.equal(agent.model, 'sonnet');
});

test('the ui unit is a unit of the file with no other keys that change the stages', () => {
  const ui = loadPipeline(ROOT).profiles.ui;
  for (const key of ['remove', 'drop', 'agents', 'stages', 'ladder', 'settings']) {
    assert.equal(key in ui, false, `ui has ${key}`);
  }
});
