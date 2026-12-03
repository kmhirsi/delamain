/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from './webui-model.mjs';
import { roster } from './webui-roster.mjs';

const FIXTURE = fileURLToPath(new URL('../fixtures/webui', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const DAY = 24 * 3600e3;
const PID = 4242;
const pidAlive = (pid) => pid === PID;
const BOARD = { parent: { n: 200, title: 'Parent', state: 'OPEN', status: 'In progress' }, children: [] };
const WORKTREES = [];

const AGENTS = {
  'swarm-coder': ['Ticket-swarm coder. Implements one ticket in its own worktree.', 'haiku'],
  'swarm-tester': ['Ticket-swarm tester. Writes the tests for one ticket.', 'haiku'],
  'swarm-reviewer': ['Ticket-swarm reviewer. Read-only. Returns PASS or FAIL.', 'haiku'],
  'swarm-merger': ['Ticket-swarm conflict resolver. Settles a merge.', 'haiku'],
  'swarm-optimizer': ['Ticket-swarm optimizer. Read-only. Returns a split.', 'sonnet'],
};

/** A temp repo root with the agent files of AGENTS and, when `roleModels` is given, a board config. */
function fixture(t, { roleModels, withConfig = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'roster-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const [name, [description, model]] of Object.entries(AGENTS)) {
    writeFileSync(
      path.join(agents, `${name}.md`),
      `---\nname: ${name}\ndescription: ${description}\nmodel: ${model}\n---\n\n# ${name}\n`,
    );
  }
  if (withConfig) {
    const dir = path.join(root, 'docs', 'agents');
    mkdirSync(dir, { recursive: true });
    const swarm = roleModels ? { roleModels } : {};
    writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ repo: 'o/r', swarm }));
  }
  return root;
}

const at = (daysAgo) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

const usageRecord = (daysAgo, { role, model, costUsd, durationMs }) => ({
  t: at(daysAgo),
  key: 'p200',
  ticket: 201,
  role,
  model,
  effort: 'medium',
  costUsd,
  durationMs,
  usage: {},
  limitWaitMs: 0,
});

const USAGE = [
  usageRecord(1, { role: 'coder', model: 'Haiku', costUsd: 0.1, durationMs: 60_000 }),
  usageRecord(2, { role: 'coder', model: 'Sonnet', costUsd: 0.3, durationMs: 120_000 }),
  usageRecord(3, { role: 'reviewer', model: 'Haiku', costUsd: 0.2, durationMs: 30_000 }),
  // older than 30 days: left out
  usageRecord(50, { role: 'coder', model: 'Opus', costUsd: 9, durationMs: 999_000 }),
];

const round = (daysAgo, model, verdict) => ({
  round: 1,
  tier: { model, effort: 'medium' },
  verdict,
  stage: verdict === 'pass' ? null : 'review',
  startedAt: at(daysAgo),
  endedAt: verdict === 'running' ? null : at(daysAgo),
  agents: [],
  gates: [],
  findings: [],
});

const HISTORY = [
  round(1, 'haiku', 'pass'),
  round(2, 'haiku', 'pass'),
  round(3, 'haiku', 'fail'),
  round(0.5, 'haiku', 'running'), // still running: not a finished round
  round(4, 'sonnet', 'pass'),
  round(50, 'sonnet', 'pass'), // older than 30 days: left out
];

const view = (root, opts = {}) => roster({ root, usage: USAGE, history: HISTORY, now: NOW, ...opts });
const roleOf = (r) => r.role.replace(/^swarm-/u, '');
const find = (list, key, name) => list.find((x) => x[key] === name);
const near = (a, b) => Math.abs(a - b) < 1e-9;

void test('roles come from the agent files and the orchestrator', (t) => {
  const { roles } = view(fixture(t));
  const names = roles.map((r) => roleOf(r)).toSorted();
  assert.deepEqual(names, ['coder', 'merger', 'optimizer', 'orchestrator', 'reviewer', 'tester']);
});

void test('a role has its description, agent file and pinned tier', (t) => {
  const { roles } = view(fixture(t, { roleModels: { merger: 'haiku' } }));
  const merger = roles.find((r) => roleOf(r) === 'merger');
  const coder = roles.find((r) => roleOf(r) === 'coder');
  assert.equal(merger.description, AGENTS['swarm-merger'][0]);
  assert.equal(merger.pinned, 'haiku');
  assert.ok(merger.file.endsWith('swarm-merger.md'));
  assert.equal(coder.description, AGENTS['swarm-coder'][0]);
  assert.equal(coder.pinned, null);
});

void test('reviewer and optimizer are read-only; the coder is not', () => {
  const { roles } = roster({ root: REPO, usage: [], history: [], now: NOW });
  const access = (name) => roles.find((r) => roleOf(r) === name)?.access ?? '';
  assert.match(access('reviewer'), /read-only/iu);
  assert.match(access('optimizer'), /read-only/iu);
  assert.doesNotMatch(access('coder'), /read-only/iu);
});

void test('each role has runs, mean time and mean cost of the last 30 days', (t) => {
  const { roles } = view(fixture(t));
  const stats = (name) => {
    const r = roles.find((x) => roleOf(x) === name);
    return { runs: r.runs, meanMs: r.meanMs, meanCost: r.meanCost };
  };
  const coder = stats('coder');
  const reviewer = stats('reviewer');
  assert.equal(coder.runs, 2);
  assert.equal(coder.meanMs, 90_000);
  assert.ok(near(coder.meanCost, 0.2));
  assert.equal(reviewer.runs, 1);
  assert.equal(reviewer.meanMs, 30_000);
  assert.ok(near(reviewer.meanCost, 0.2));
  assert.equal(stats('tester').runs, 0);
});

void test('each model has mean cost per agent run and its round pass rate with counts', (t) => {
  const { models } = view(fixture(t));
  const haiku = find(models, 'model', 'Haiku');
  const sonnet = find(models, 'model', 'Sonnet');
  assert.ok(near(haiku.meanCost, 0.15));
  assert.deepEqual({ passed: haiku.passed, rounds: haiku.rounds }, { passed: 2, rounds: 3 });
  assert.ok(near(sonnet.meanCost, 0.3));
  assert.deepEqual({ passed: sonnet.passed, rounds: sonnet.rounds }, { passed: 1, rounds: 1 });
});

void test('each model has the plan-when rubric of update-gh-board', () => {
  const { models } = roster({ root: REPO, usage: USAGE, history: HISTORY, now: NOW });
  for (const name of ['Haiku', 'Sonnet', 'Opus']) {
    const m = find(models, 'model', name);
    assert.equal(typeof m.planWhen, 'string', `${name} planWhen is a string`);
    assert.ok(m.planWhen.length > 0, `${name} planWhen is not empty`);
  }
});

void test('no usage records gives zero counts, not an error', (t) => {
  const { roles, models } = roster({ root: fixture(t), usage: [], history: [], now: NOW });
  for (const r of roles) {
    assert.equal(r.runs, 0, `${roleOf(r)} runs`);
    assert.ok(!Number.isNaN(r.meanMs) && !Number.isNaN(r.meanCost), `${roleOf(r)} means are numbers`);
  }
  for (const m of models) {
    assert.deepEqual({ passed: m.passed, rounds: m.rounds }, { passed: 0, rounds: 0 }, m.model);
    assert.ok(!Number.isNaN(m.meanCost), `${m.model} mean cost is a number`);
  }
});

void test('a repo without a board config still lists the roles, with no pin', (t) => {
  const { roles } = view(fixture(t, { withConfig: false }));
  assert.ok(roles.length >= 6);
  assert.ok(roles.every((r) => r.pinned === null));
});

void test('snapshot adds the roster', (t) => {
  const root = fixture(t, { roleModels: { merger: 'haiku' } });
  cpSync(FIXTURE, root, { recursive: true });
  const v = snapshot(root, NOW, { board: BOARD, worktrees: WORKTREES, pidAlive });
  assert.ok(Array.isArray(v.roster.roles));
  assert.ok(Array.isArray(v.roster.models));
  assert.ok(v.roster.roles.some((r) => roleOf(r) === 'coder'));
});
