import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from './webui-model.mjs';
import { roster, ticketsOf } from './webui-roster.mjs';
import { AGENT_DENY } from '../../providers/index.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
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
  usageRecord(1, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 60_000 }),
  usageRecord(2, { role: 'coder', model: 'Tier 2', costUsd: 0.3, durationMs: 120_000 }),
  usageRecord(3, { role: 'reviewer', model: 'Tier 1', costUsd: 0.2, durationMs: 30_000 }),
  // older than 30 days: left out
  usageRecord(50, { role: 'coder', model: 'Tier 3', costUsd: 9, durationMs: 999_000 }),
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
  round(1, 'tier1', 'pass'),
  round(2, 'tier1', 'pass'),
  round(3, 'tier1', 'fail'),
  round(0.5, 'tier1', 'running'), // still running: not a finished round
  round(4, 'tier2', 'pass'),
  round(50, 'tier2', 'pass'), // older than 30 days: left out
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
  const { roles } = view(fixture(t, { roleModels: { merger: 'tier1' } }));
  const merger = roles.find((r) => roleOf(r) === 'merger');
  const coder = roles.find((r) => roleOf(r) === 'coder');
  assert.equal(merger.description, AGENTS['swarm-merger'][0]);
  assert.equal(merger.pinned, 'tier1');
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

void test('each role has the name of its definition', (t) => {
  const { roles } = view(fixture(t));
  const names = Object.fromEntries(roles.map((r) => [r.role, r.definition]));
  assert.equal(names.coder, 'swarm-coder');
  assert.equal(names.optimizer, 'swarm-optimizer');
  // The orchestrator is a skill: its settings key is its role.
  assert.equal(names.orchestrator, 'orchestrator');
});

void test('each role has its mean compactions per run of the last 30 days', (t) => {
  const usage = [
    { ...usageRecord(1, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }), compactions: 3 },
    { ...usageRecord(2, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }), compactions: 0 },
    // A record with no count, as an orchestrator turn has, counts as none.
    usageRecord(3, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }),
    { ...usageRecord(50, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }), compactions: 99 },
  ];
  const { roles } = view(fixture(t), { usage });
  assert.equal(find(roles, 'role', 'coder').compactions, 1);
  assert.equal(find(roles, 'role', 'tester').compactions, 0);
});

void test('spawnTokens is the mean of the records that have it, and null with none', (t) => {
  const usage = [
    { ...usageRecord(1, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }), spawnTokens: 18_000 },
    { ...usageRecord(2, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }), spawnTokens: 20_000 },
    usageRecord(3, { role: 'coder', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }),
    usageRecord(3, { role: 'reviewer', model: 'Tier 1', costUsd: 0.1, durationMs: 1 }),
  ];
  const { roles } = view(fixture(t), { usage });
  assert.equal(find(roles, 'role', 'coder').spawnTokens, 19_000);
  assert.equal(find(roles, 'role', 'reviewer').spawnTokens, null);
  assert.equal(find(roles, 'role', 'tester').spawnTokens, null);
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
  const haiku = find(models, 'model', 'Tier 1');
  const sonnet = find(models, 'model', 'Tier 2');
  assert.ok(near(haiku.meanCost, 0.15));
  assert.deepEqual({ passed: haiku.passed, rounds: haiku.rounds }, { passed: 2, rounds: 3 });
  assert.ok(near(sonnet.meanCost, 0.3));
  assert.deepEqual({ passed: sonnet.passed, rounds: sonnet.rounds }, { passed: 1, rounds: 1 });
});

void test('each model has the plan-when rubric of update-gh-board', () => {
  const { models } = roster({ root: REPO, usage: USAGE, history: HISTORY, now: NOW });
  for (const name of ['Tier 1', 'Tier 2', 'Tier 3']) {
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

void test('the counts are those of the active Provider only', () => {
  const usage = [
    ...USAGE,
    { ...usageRecord(1, { role: 'coder', model: 'Tier 2', costUsd: 5, durationMs: 1 }), provider: 'antigravity' },
  ];
  const claude = roster({ root: REPO, usage, history: [], now: NOW, provider: 'claude' });
  const antigravity = roster({ root: REPO, usage, history: [], now: NOW, provider: 'antigravity' });
  assert.ok(near(find(claude.models, 'model', 'Tier 2').meanCost, 0.3));
  assert.ok(near(find(antigravity.models, 'model', 'Tier 2').meanCost, 5));
  assert.equal(find(antigravity.roles, 'role', 'coder').runs, 1);
  assert.equal(find(claude.roles, 'role', 'coder').runs, 2);
});

void test('a record with no provider counts under the default Provider', () => {
  const usage = [
    { ...usageRecord(1, { role: 'coder', model: 'Tier 1', costUsd: 0.4, durationMs: 1 }), provider: null },
  ];
  const claude = roster({ root: REPO, usage, history: [], now: NOW });
  const other = roster({ root: REPO, usage, history: [], now: NOW, provider: 'antigravity' });
  assert.ok(near(find(claude.models, 'model', 'Tier 1').meanCost, 0.4));
  assert.ok(near(find(other.models, 'model', 'Tier 1').meanCost, 0));
});

void test('the round pass rates count only the rounds of the active Provider', () => {
  const history = [
    { ...round(1, 'tier1', 'pass'), provider: 'antigravity' },
    { ...round(2, 'tier1', 'fail'), provider: 'claude' },
    round(3, 'tier1', 'pass'), // no provider: the default
  ];
  const haiku = (provider) => {
    const m = find(roster({ root: REPO, usage: [], history, now: NOW, provider }).models, 'model', 'Tier 1');
    return { passed: m.passed, rounds: m.rounds };
  };
  assert.deepEqual(haiku('claude'), { passed: 1, rounds: 2 });
  assert.deepEqual(haiku('antigravity'), { passed: 1, rounds: 1 });
});

void test('each model entry carries its tier', () => {
  const { models } = roster({ root: REPO, usage: [], history: [], now: NOW });
  assert.deepEqual(
    models.map((m) => m.tier),
    ['tier1', 'tier2', 'tier3'],
  );
});

void test('snapshot adds the roster', (t) => {
  const root = fixture(t, { roleModels: { merger: 'tier1' } });
  cpSync(FIXTURE, root, { recursive: true });
  const v = snapshot(root, NOW, { board: BOARD, worktrees: WORKTREES, pidAlive });
  assert.ok(Array.isArray(v.roster.roles));
  assert.ok(Array.isArray(v.roster.models));
  assert.ok(v.roster.roles.some((r) => roleOf(r) === 'coder'));
});

const withProvider = (record, provider) => (provider === undefined ? record : { ...record, provider });
const sonnetCost = (models) => find(models, 'model', 'Tier 2').meanCost;
const CLAUDE_SONNET = withProvider(
  usageRecord(1, { role: 'coder', model: 'Tier 2', costUsd: 0.5, durationMs: 60_000 }),
  'claude',
);
const ANTIGRAVITY_SONNET = withProvider(
  usageRecord(1, { role: 'coder', model: 'Tier 2', costUsd: 7, durationMs: 60_000 }),
  'antigravity',
);
const NO_PROVIDER_SONNET = withProvider(
  usageRecord(2, { role: 'coder', model: 'Tier 2', costUsd: 0.3, durationMs: 60_000 }),
  undefined,
);

void test('an Antigravity record does not change the Claude Sonnet meanCost when Claude is active', (t) => {
  const root = fixture(t);
  const alone = roster({ root, usage: [CLAUDE_SONNET], history: [], now: NOW, provider: 'claude' });
  const mixed = roster({
    root,
    usage: [CLAUDE_SONNET, ANTIGRAVITY_SONNET],
    history: [],
    now: NOW,
    provider: 'claude',
  });
  assert.ok(near(sonnetCost(mixed.models), 0.5));
  assert.equal(sonnetCost(mixed.models), sonnetCost(alone.models));
});

void test('a Claude record does not change the Sonnet meanCost when Antigravity is active', (t) => {
  const root = fixture(t);
  const mixed = roster({
    root,
    usage: [CLAUDE_SONNET, ANTIGRAVITY_SONNET],
    history: [],
    now: NOW,
    provider: 'antigravity',
  });
  assert.ok(near(sonnetCost(mixed.models), 7));
});

void test('roles count only the runs of the active provider', (t) => {
  const root = fixture(t);
  const usage = [CLAUDE_SONNET, ANTIGRAVITY_SONNET];
  const coderRuns = (provider) =>
    roster({ root, usage, history: [], now: NOW, provider }).roles.find((r) => roleOf(r) === 'coder').runs;
  assert.equal(coderRuns('claude'), 1);
  assert.equal(coderRuns('antigravity'), 1);
  assert.equal(coderRuns('other'), 0);
});

void test('a usage record with no provider counts under the default provider', (t) => {
  const root = fixture(t);
  const usage = [CLAUDE_SONNET, NO_PROVIDER_SONNET];
  const claude = roster({ root, usage, history: [], now: NOW, provider: 'claude' });
  assert.ok(near(sonnetCost(claude.models), 0.4));
  const antigravity = roster({ root, usage, history: [], now: NOW, provider: 'antigravity' });
  assert.equal(sonnetCost(antigravity.models), 0);
});

void test('each model entry carries its tier', (t) => {
  const { models } = view(fixture(t), { provider: 'claude' });
  const tiers = Object.fromEntries(models.map((m) => [m.model, m.tier]));
  assert.deepEqual(tiers, { 'Tier 1': 'tier1', 'Tier 2': 'tier2', 'Tier 3': 'tier3' });
});

void test('round pass rates count only the rounds of the active provider; no provider is the default', (t) => {
  const root = fixture(t);
  const rounds = [
    withProvider(round(1, 'tier1', 'pass'), 'claude'),
    withProvider(round(2, 'tier1', 'fail'), 'antigravity'),
    withProvider(round(3, 'tier1', 'pass'), undefined),
  ];
  const haiku = (provider) =>
    find(roster({ root, usage: [], history: rounds, now: NOW, provider }).models, 'model', 'Tier 1');
  assert.deepEqual({ passed: haiku('claude').passed, rounds: haiku('claude').rounds }, { passed: 2, rounds: 2 });
  assert.deepEqual(
    { passed: haiku('antigravity').passed, rounds: haiku('antigravity').rounds },
    { passed: 0, rounds: 1 },
  );
});

const tier = (model, effort) => ({ model, effort });
const roundAt = (daysAgo, model, effort, verdict) => ({ ...round(daysAgo, model, verdict), tier: tier(model, effort) });
const runAt = (model, effort, costUsd) => ({
  ...usageRecord(1, { role: 'coder', model, costUsd, durationMs: 1 }),
  effort,
});
const ticket = (phase, rounds, more = {}) => ({ phase, rounds, cost: 0, provider: null, unit: null, ...more });
const rungOf = (models, model, effort) => find(models, 'model', model).rungs.find((r) => r.effort === effort);

void test('each model has one rung per effort with its rounds and the mean cost of a run', (t) => {
  const usage = [runAt('tier1', 'medium', 0.1), runAt('tier1', 'medium', 0.3), runAt('tier1', 'xhigh', 2)];
  const history = [
    roundAt(1, 'tier1', 'medium', 'pass'),
    roundAt(2, 'tier1', 'medium', 'fail'),
    roundAt(2, 'tier1', 'medium', 'soft'),
    roundAt(1, 'tier1', 'medium', 'running'),
    roundAt(3, 'tier1', 'high', 'pass'),
    roundAt(50, 'tier1', 'high', 'pass'), // older than 30 days: left out
  ];
  const { models } = view(fixture(t), { usage, history });
  assert.deepEqual(
    find(models, 'model', 'Tier 1').rungs.map((r) => r.effort),
    ['medium', 'high', 'xhigh'],
  );
  const medium = rungOf(models, 'Tier 1', 'medium');
  assert.deepEqual({ passed: medium.passed, rounds: medium.rounds }, { passed: 1, rounds: 3 });
  assert.ok(near(medium.meanCost, 0.2));
  assert.deepEqual(rungOf(models, 'Tier 1', 'high'), { effort: 'high', passed: 1, rounds: 1, meanCost: null });
  assert.equal(rungOf(models, 'Tier 1', 'xhigh').meanCost, 2);
  // No run and no round: the cost is not a zero.
  assert.deepEqual(rungOf(models, 'Tier 3', 'medium'), { effort: 'medium', passed: 0, rounds: 0, meanCost: null });
});

void test('without the tickets the roster has no landed, starts, stopped or units', (t) => {
  const r = view(fixture(t));
  assert.ok(r.models.every((m) => !Object.hasOwn(m, 'starts')));
  assert.ok(r.models.every((m) => m.rungs.every((rung) => !Object.hasOwn(rung, 'landed'))));
  assert.ok(!Object.hasOwn(r, 'stopped') && !Object.hasOwn(r, 'units'));
});

const TICKETS = [
  // Started on Haiku, climbed, landed at Sonnet medium.
  ticket(
    'done',
    [
      roundAt(5, 'tier1', 'medium', 'fail'),
      roundAt(4, 'tier1', 'xhigh', 'fail'),
      roundAt(3, 'tier2', 'medium', 'pass'),
    ],
    { cost: 3, unit: 'default' },
  ),
  ticket('done', [roundAt(2, 'tier1', 'medium', 'pass')], { cost: 1, unit: 'default' }),
  // Every tier failed: it needs a person.
  ticket('exhausted', [roundAt(6, 'tier3', 'high', 'fail'), roundAt(5, 'tier3', 'xhigh', 'fail')], {
    cost: 9,
    unit: 'ui',
  }),
  // Passed the review but did not land.
  ticket('critical', [roundAt(1, 'tier3', 'medium', 'pass')], { cost: 2, unit: 'ui' }),
  // Still running, and its log names no unit.
  ticket('running', [roundAt(1, 'tier2', 'medium', 'running')], { cost: 5 }),
  // Started before the 30 days and landed in them.
  ticket('done', [roundAt(40, 'tier1', 'medium', 'fail'), roundAt(20, 'tier1', 'high', 'pass')], { unit: 'light' }),
  // Too old, another Provider, and no round: all left out.
  ticket('done', [roundAt(50, 'tier1', 'medium', 'pass')], { unit: 'default' }),
  ticket('exhausted', [roundAt(1, 'tier3', 'xhigh', 'fail')], { provider: 'antigravity', unit: 'ui' }),
  ticket('exhausted', [], { unit: 'ui' }),
];
const counted = (t) => view(fixture(t), { tickets: TICKETS });

void test('a rung has the tickets that landed at it', (t) => {
  const { models } = counted(t);
  assert.equal(rungOf(models, 'Tier 2', 'medium').landed, 1);
  assert.equal(rungOf(models, 'Tier 1', 'medium').landed, 1);
  assert.equal(rungOf(models, 'Tier 1', 'high').landed, 1);
  assert.equal(rungOf(models, 'Tier 1', 'xhigh').landed, 0);
  // A pass of the review is not a landing.
  assert.equal(rungOf(models, 'Tier 3', 'medium').landed, 0);
});

void test('a model has the tickets that started on it in the 30 days', (t) => {
  const starts = Object.fromEntries(counted(t).models.map((m) => [m.model, m.starts]));
  assert.deepEqual(starts, { 'Tier 1': 2, 'Tier 2': 1, 'Tier 3': 2 });
});

void test('stopped counts the tickets that failed every rung', (t) => {
  assert.equal(counted(t).stopped, 1);
  assert.equal(view(fixture(t), { tickets: TICKETS, provider: 'antigravity' }).stopped, 1);
  assert.equal(view(fixture(t), { tickets: [] }).stopped, 0);
});

void test('each unit has its tickets and their mean cost; a ticket with no known unit is in none', (t) => {
  const { units } = counted(t);
  assert.deepEqual(Object.keys(units).toSorted(), ['default', 'light', 'ui']);
  assert.deepEqual(units.default, { tickets: 2, meanCost: 2 });
  assert.deepEqual(units.ui, { tickets: 2, meanCost: 5.5 });
  assert.deepEqual(units.light, { tickets: 1, meanCost: 0 });
  assert.deepEqual(view(fixture(t), { tickets: [] }).units, {});
});

const line = (n, text) => ({ t: '10:00', ticket: n, text });

void test('ticketsOf reads the unit of a ticket from the log of its run', () => {
  const runs = [
    {
      providerId: 'claude',
      lines: [
        line(null, 'START parent #200'),
        line(1, 'profile light'),
        line(1, 'profile ui, no tester'),
        line(2, 'Tests: none, no tester (profile no-tests)'),
        line(3, 'Tests: none, no tester'),
        line(4, 'round 1 tier2 medium: coder + tester'),
      ],
      tickets: {
        1: { phase: 'done', cost: 2, history: [round(1, 'tier1', 'pass')] },
        2: { phase: 'done' },
        3: { phase: 'done' },
        4: { phase: 'running', provider: 'antigravity' },
        5: { phase: 'blocked' },
      },
    },
    { providerId: null, tickets: { 6: { phase: 'done' } } },
  ];
  const found = ticketsOf(runs);
  assert.deepEqual(
    found.map((T) => T.unit),
    ['ui', 'no-tests', 'default', 'default', null, null],
  );
  assert.deepEqual(
    found.map((T) => T.provider),
    ['claude', 'claude', 'claude', 'antigravity', 'claude', null],
  );
  assert.deepEqual(
    { phase: found[0].phase, cost: found[0].cost, rounds: found[0].rounds.length },
    {
      phase: 'done',
      cost: 2,
      rounds: 1,
    },
  );
  assert.deepEqual(found[4].rounds, []);
});

void test('the roster has the deny rules and the tools the runner gives every swarm agent', (t) => {
  const { baseDeny, baseTools } = view(fixture(t));
  assert.deepEqual(baseDeny, AGENT_DENY);
  assert.ok(baseDeny.includes('Bash(git push:*)'));
  assert.deepEqual(baseTools, ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Monitor', 'TaskStop']);
});

void test('the roster of the snapshot counts the tickets of the runs', (t) => {
  const root = fixture(t);
  cpSync(FIXTURE, root, { recursive: true });
  const { roster: r } = snapshot(root, NOW, { board: BOARD, worktrees: WORKTREES, pidAlive });
  assert.equal(typeof r.stopped, 'number');
  assert.equal(typeof r.units, 'object');
  assert.ok(r.models.every((m) => typeof m.starts === 'number' && m.rungs.length === 3));
  assert.ok(Array.isArray(r.baseDeny) && Array.isArray(r.baseTools));
});
