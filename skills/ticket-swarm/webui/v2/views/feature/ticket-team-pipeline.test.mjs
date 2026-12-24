import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { snapshot } from '../../../model/webui-model.mjs';
import { defaultPipeline } from '../../../../runner/pipeline/pipeline.mjs';
import '../../../../fixtures/view-dom.mjs';
import { removeLater } from '../../../../fixtures/remove-later.mjs';

const { ticketTeam } = await import('./ticket-team.mjs');
const { seatsOf } = await import('../../shell/strand-tree.mjs');

const FIXTURE = path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'webui');
const NOW = new Date('2026-11-20T12:00:00.000Z');
const PID = 4242;
const pidAlive = (pid) => pid === PID;

const WORKERS = {
  coder: { role: 'coder', agent: 'swarm-coder', owns: 'source' },
  tester: { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
  docs: { role: 'docs', agent: 'swarm-coder', owns: ['docs/**'] },
};

const reviewStage = (id, roles) => ({
  id,
  kind: 'review',
  agents: roles.map((role) => ({ role, agent: 'swarm-reviewer' })),
  splitAbove: 4000,
  fail: 'hard',
});

function pipeline(roles, checks) {
  const p = defaultPipeline();
  const [work, merge, gates, review, land] = p.stages;
  work.agents = roles.map((role) => WORKERS[role]);
  merge.order = ['base', ...roles];
  p.stages = [work, merge, ...(checks ?? [gates, review]), land];
  return p;
}

const CHECKS = [
  reviewStage('review', ['reviewer']),
  { id: 'lint', kind: 'gates', commands: ['npm run check'], rerun: [], fail: 'soft' },
  reviewStage('ui-review', ['ui-reviewer']),
];
const CHECK_IDS = CHECKS.map((s) => s.id);

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-'));
  t.after(() => removeLater(root));
  cpSync(FIXTURE, root, { recursive: true });
  const dir = path.join(root, '.claude', 'swarm');
  const at = new Date(NOW.getTime() - 5000);
  for (const name of readdirSync(dir, { recursive: true })) {
    if (String(name).startsWith('p200')) {
      utimesSync(path.join(dir, String(name)), at, at);
    }
  }
  const file = (name) => path.join(dir, name);
  return {
    root,
    file,
    state: (key) => JSON.parse(readFileSync(file(`${key}.json`), 'utf8')),
    write: (name, text) => writeFileSync(file(name), text),
  };
}

const view = (root, opts = {}) => snapshot(root, NOW, { worktrees: [], pidAlive, ...opts });

function runWith(t, copy, step) {
  const f = fixture(t);
  const state = f.state('p200');
  if (copy) {
    state.pipeline = copy;
  }
  if (step) {
    state.tickets[201].step = step;
  }
  f.write('p200.json', JSON.stringify(state));
  return view(f.root, { key: 'p200' });
}

const pipelineOf = (v, key = 'p200') => v.runs.find((r) => r.key === key).pipeline;
const names = (list) => list.map((item) => (typeof item === 'string' ? item : (item.role ?? item.id)));
const workerNames = (p) => names(p.workers);
const checkNames = (p) => names(p.stages).filter((id) => !['build', 'merge', 'land'].includes(id));

const rolesAtWork = (v) =>
  v.run.agents
    .filter((a) => a.ticket === 201)
    .map((a) => a.role)
    .toSorted();

const round = (n, verdict, { stage = null, roles = [], agents = [] } = {}) => ({
  round: n,
  tier: { model: 'sonnet', effort: 'medium' },
  verdict,
  stage,
  agents: agents.map((role) => ({ role, model: 'sonnet', effort: 'medium', ms: 60e3, costUsd: 0.1 })),
  gates: [],
  findings: roles.map((role) => ({ role, severity: 'major', text: 'src/a.mjs: wrong' })),
});

const ticket = (step, history, more = {}) => ({
  n: 316,
  state: 'running',
  status: 'In progress',
  phase: 'running',
  run: 'p312',
  planned: 'Tier 2',
  tier: { model: 'sonnet', effort: 'medium' },
  round: history.length,
  step,
  history,
  ...more,
});

const teamOf = (own, p, { live = [], done = false } = {}) =>
  ticketTeam(own, { pipeline: p, done, agents: live.map((role) => ({ ticket: own.n, role, model: 'sonnet' })) });
const ids = (team) => seatsOf(team.tree).map((own) => own.id.replace('build:', ''));
const states = (team) =>
  seatsOf(team.tree)
    .map((own) => `${own.id.replace('build:', '')}:${own.state}`)
    .join(' ');
const backs = (team) => team.backs.map(({ from, text, tone }) => `${text} ${from} ${tone}`);

for (const roles of [['coder'], ['coder', 'tester'], ['coder', 'tester', 'docs']]) {
  const count = roles.length;
  void test(`a run with ${count} worker(s) has them in its pipeline and draws them all`, (t) => {
    const p = pipelineOf(runWith(t, pipeline(roles)));
    assert.deepEqual(workerNames(p), roles);
    const first = roles.length > 1 ? roles : ['build'];
    assert.deepEqual(ids(teamOf(ticket(null, []), p)), [...first, 'merge', 'gates', 'review', 'land']);
  });

  void test(`a work step of ${count} worker(s) lists one agent for each`, (t) => {
    const step = roles.map((r) => ({ coder: 'code', tester: 'test' })[r] ?? r).join('+');
    const v = runWith(t, pipeline(roles), step);
    assert.deepEqual(rolesAtWork(v), roles.toSorted());
  });
}

void test('the 3 workers work side by side, and one that finished is done', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester', 'docs'])));
  const own = ticket('code+test+docs', [round(1, 'running', { stage: 'build', agents: ['docs'] })]);
  assert.equal(
    states(teamOf(own, p, { live: ['coder', 'tester'] })),
    'coder:now tester:now docs:done merge:todo gates:todo review:todo land:todo',
  );
});

void test('each check stage has its seat, in file order', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester'], CHECKS)));
  assert.deepEqual(checkNames(p), CHECK_IDS);
  assert.deepEqual(ids(teamOf(ticket(null, []), p)), ['coder', 'tester', 'merge', ...CHECK_IDS, 'land']);
});

void test('a failed check stage with its own id sends the round back from that seat', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester'], CHECKS)));
  const history = [
    round(1, 'soft', { stage: 'lint', roles: ['coder'] }),
    round(2, 'fail', { stage: 'ui-review', roles: ['tester'] }),
    round(3, 'running', { stage: 'build' }),
  ];
  assert.deepEqual(backs(teamOf(ticket('test', history), p)), ['Round 1 lint amber', 'Round 2 ui-review red']);
});

void test('a landed ticket has every seat of its pipeline done', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder'], CHECKS)));
  const own = ticket(null, [round(1, 'pass')], { state: 'Done', status: 'Done', phase: 'done' });
  const team = teamOf(own, p, { done: true });
  assert.deepEqual(ids(team), ['build', 'merge', ...CHECK_IDS, 'land']);
  assert.ok(seatsOf(team.tree).every((seat) => seat.state === 'done'));
});

void test('a Tests: none ticket has no tester, also with a pipeline of 3 workers', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester', 'docs'])));
  const own = ticket(null, [], { noTests: true });
  assert.deepEqual(ids(teamOf(own, p)), ['coder', 'docs', 'merge', 'gates', 'review', 'land']);
});

void test('the review step lists each reviewer of the review stage', (t) => {
  const copy = pipeline(['coder'], [reviewStage('review', ['reviewer', 'ui-reviewer'])]);
  const v = runWith(t, copy, 'review');
  assert.deepEqual(rolesAtWork(v), ['reviewer', 'ui-reviewer']);
});

void test('the merger step lists the merger', (t) => {
  const v = runWith(t, pipeline(['coder', 'tester', 'docs']), 'merger');
  assert.deepEqual(rolesAtWork(v), ['merger']);
});

void test('a run with no copy draws the default', (t) => {
  const v = runWith(t, null);
  for (const key of ['p200', 'p100']) {
    const p = pipelineOf(v, key);
    assert.deepEqual(workerNames(p), ['coder', 'tester'], key);
    assert.deepEqual(checkNames(p), ['gates', 'review'], key);
    assert.deepEqual(ids(teamOf(ticket(null, []), p)), ['coder', 'tester', 'merge', 'gates', 'review', 'land']);
  }
  assert.deepEqual(rolesAtWork(v), ['coder', 'tester']);
});

void test('each run has its own pipeline', (t) => {
  const v = runWith(t, pipeline(['coder', 'tester', 'docs']));
  assert.deepEqual(workerNames(pipelineOf(v, 'p200')), ['coder', 'tester', 'docs']);
  assert.deepEqual(workerNames(pipelineOf(v, 'p100')), ['coder', 'tester']);
});
