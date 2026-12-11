import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipelineChecks } from './pipeline.mjs';

const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer'];
const PIPELINE = 'docs/agents/pipeline.json';
const BOARD = 'docs/agents/board.json';
const json = (value) => JSON.stringify(value, null, 2);

/** A valid base pipeline: the loop of today, with the reviewer as the review stage's agent. */
const BASE = {
  version: 1,
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    {
      id: 'merge',
      kind: 'merge',
      order: ['base', 'coder', 'tester'],
      conflict: 'owner',
      resolver: 'swarm-merger',
    },
    { id: 'gates', kind: 'gates', commands: [], rerun: [], fail: 'soft' },
    {
      id: 'review',
      kind: 'review',
      agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }],
      splitAbove: 4000,
      fail: 'hard',
    },
    { id: 'land', kind: 'land' },
  ],
  back: { to: 'build', who: 'roles-in-findings' },
};

/** A review stage with the UI reviewer, as a unit adds it. */
const uiStage = (agent) => ({
  id: 'ui-review',
  kind: 'review',
  agents: [{ role: 'ui', agent }],
  fail: 'hard',
});

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' });
const exec = (root) => (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });

/**
 * A git repo in a new temp folder. `agents` are the agent definitions in `.claude/agents`; `pipeline` and `board`
 * are the files written to `docs/agents`, as objects (null for none).
 */
function repo({ agents = AGENTS, pipeline = null, board = null }) {
  const root = mkdtempSync(path.join(tmpdir(), 'pipeline-units-health-'));
  git(root, ['init', '-q']);
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  for (const name of agents) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `---\nname: ${name}\n---\n`);
  }
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  if (pipeline !== null) {
    writeFileSync(path.join(root, PIPELINE), json(pipeline));
  }
  if (board !== null) {
    writeFileSync(path.join(root, BOARD), json(board));
  }
  return root;
}

/** The outcome rows of the pipeline health checks in the repo `root`: each check run, with its id. */
function rowsOf(root) {
  const checks = pipelineChecks({ root, exec: exec(root) });
  assert.ok(Array.isArray(checks), 'pipelineChecks(ctx) returns a list of checks');
  return checks.map((check) => Object.assign({ id: check.id }, check.run(root, { exec: exec(root) })));
}

/** The rows that mention `unit`, in their text. */
const rowsFor = (rows, unit) => rows.filter((row) => JSON.stringify(row).includes(unit));

/** The rows that warn about the missing `swarm.shot`. */
const shotWarnings = (rows) => rows.filter((row) => row.status === 'warn' && /swarm\.shot/u.test(JSON.stringify(row)));

void test('a unit whose pipeline resolves and whose agents exist: its row passes', (t) => {
  const root = repo({
    pipeline: {
      ...BASE,
      profiles: {
        'docs-unit': { when: 'Area: docs', remove: ['tester'] },
        'frontend-unit': { add: [{ after: 'review', stage: uiStage('swarm-reviewer') }] },
      },
    },
    board: { swarm: { shot: 'node shot.mjs' } },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rows = rowsOf(root);
  for (const unit of ['docs-unit', 'frontend-unit']) {
    const mine = rowsFor(rows, unit);
    assert.ok(mine.length > 0, `a row names ${unit}`);
    assert.ok(
      mine.every((row) => row.status === 'pass'),
      JSON.stringify(mine),
    );
  }
});

void test('a unit that adds an agent with no definition file: fail row naming the agent and the unit', (t) => {
  const root = repo({
    pipeline: {
      ...BASE,
      profiles: {
        'frontend-unit': { add: [{ after: 'review', stage: uiStage('swarm-ui-missing') }] },
      },
    },
    board: { swarm: { shot: 'node shot.mjs' } },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mine = rowsOf(root).filter((row) => row.id === 'pipeline-unit-frontend-unit');
  const failed = mine.filter((row) => row.status === 'fail');
  assert.equal(failed.length, 1, JSON.stringify(mine));
  assert.match(JSON.stringify(failed[0]), /swarm-ui-missing/u);
  assert.match(JSON.stringify(failed[0]), /frontend-unit/u);
});

void test('a unit naming swarm-ui-reviewer with no swarm.shot: warn row', (t) => {
  const root = repo({
    agents: [...AGENTS, 'swarm-ui-reviewer'],
    pipeline: {
      ...BASE,
      profiles: {
        'frontend-unit': { add: [{ after: 'review', stage: uiStage('swarm-ui-reviewer') }] },
      },
    },
    board: { swarm: {} },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rows = rowsOf(root);
  assert.equal(shotWarnings(rows).length, 1, JSON.stringify(rows));
});

void test('a unit naming swarm-ui-reviewer with swarm.shot set: no shot warning', (t) => {
  const root = repo({
    agents: [...AGENTS, 'swarm-ui-reviewer'],
    pipeline: {
      ...BASE,
      profiles: {
        'frontend-unit': { add: [{ after: 'review', stage: uiStage('swarm-ui-reviewer') }] },
      },
    },
    board: { swarm: { shot: 'node shot.mjs' } },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rows = rowsOf(root);
  assert.equal(shotWarnings(rows).length, 0, JSON.stringify(rows));
  const mine = rowsFor(rows, 'frontend-unit');
  assert.ok(
    mine.every((row) => row.status === 'pass'),
    JSON.stringify(mine),
  );
});

void test('the base pipeline naming swarm-ui-reviewer with no swarm.shot: warn row', (t) => {
  const root = repo({
    agents: [...AGENTS, 'swarm-ui-reviewer'],
    pipeline: {
      ...BASE,
      stages: structuredClone(BASE.stages).map((s) => {
        if (s.id === 'review') {
          s.agents.push({ role: 'ui', agent: 'swarm-ui-reviewer' });
        }
        return s;
      }),
    },
    board: { swarm: {} },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(shotWarnings(rowsOf(root)).length, 1);
});
