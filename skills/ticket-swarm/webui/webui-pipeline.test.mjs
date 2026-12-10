// The Web UI draws the round flow, and lists the agents of a step, from the pipeline of the run (#355;
// docs/PIPELINE.md 3.4). The shape of the items of `pipeline.workers` and `pipeline.stages` is free:
// the tests read their names and hand the whole value to `flowModel`.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { snapshot } from './webui-model.mjs';
import { startServer } from './webui-server.mjs';
import { defaultPipeline } from '../runner/pipeline.mjs';
import { flowModel } from './v2/flow.mjs';
import { closeBrowser, launchBrowser } from './browser.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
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

/** A pipeline copy with the workers `roles` and the check stages `checks` (default: those of today). */
function pipeline(roles, checks) {
  const p = defaultPipeline();
  const [work, merge, gates, review, land] = p.stages;
  work.agents = roles.map((role) => WORKERS[role]);
  merge.order = ['base', ...roles];
  p.stages = [work, merge, ...(checks ?? [gates, review]), land];
  return p;
}

/** Check stages in an order that is not the default one. */
const CHECKS = [
  reviewStage('review', ['reviewer']),
  { id: 'lint', kind: 'gates', commands: ['npm run check'], rerun: [], fail: 'soft' },
  reviewStage('ui-review', ['ui-reviewer']),
];
const CHECK_IDS = CHECKS.map((s) => s.id);

/** A private copy of the fixture, with a live run p200. `t` removes it at the end of the test. */
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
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

/** The view of the fixture whose run p200 has the pipeline `copy` (none: no copy) and ticket 201 at `step`. */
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
/** The names of the check stages, in the order the model gives them. */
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
  planned: 'Sonnet',
  tier: { model: 'sonnet', effort: 'medium' },
  round: history.length,
  step,
  history,
  ...more,
});

const ids = (model) => model.nodes.map((n) => n.id);
const states = (model) => model.nodes.map(({ id, state }) => `${id}:${state}`).join(' ');
const backs = (model) =>
  model.backs.map(({ from, to, round: n, soft }) => `R${n} ${from}>${to}${soft ? ' soft' : ''}`).toSorted();

for (const roles of [['coder'], ['coder', 'tester'], ['coder', 'tester', 'docs']]) {
  const count = roles.length;
  void test(`a run with ${count} worker(s) has them in its pipeline and draws them all`, (t) => {
    const p = pipelineOf(runWith(t, pipeline(roles)));
    assert.deepEqual(workerNames(p), roles);
    const model = flowModel(ticket(null, []), p);
    assert.deepEqual(ids(model), [...roles, 'merge', 'gates', 'review', 'land']);
    assert.ok(model.nodes.every((n) => n.state === 'todo'));
  });

  void test(`a work step of ${count} worker(s) lists one agent for each`, (t) => {
    const step = roles.map((r) => ({ coder: 'code', tester: 'test' })[r] ?? r).join('+');
    const v = runWith(t, pipeline(roles), step);
    assert.deepEqual(rolesAtWork(v), roles.toSorted());
  });
}

let chrome = null;

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

// The reason to skip the browser tests, or false. The browser that starts here serves the whole file.
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';

after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
});

void test('the 3 workers are active side by side, and one that finished is done', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester', 'docs'])));
  const t1 = ticket('code+test+docs', [round(1, 'running', { stage: 'build', agents: ['docs'] })]);
  assert.equal(
    states(flowModel(t1, p)),
    'coder:active tester:active docs:done merge:todo gates:todo review:todo land:todo',
  );
});

void test('only the third worker that the findings name works again, and the arrow goes to it', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester', 'docs'])));
  const failed = round(1, 'fail', { stage: 'review', roles: ['docs'], agents: ['coder', 'tester', 'docs'] });
  const model = flowModel(ticket('docs', [failed, round(2, 'running', { stage: 'build' })]), p);
  assert.equal(states(model), 'coder:skip tester:skip docs:active merge:todo gates:todo review:todo land:todo');
  assert.deepEqual(backs(model), ['R1 review>docs']);
});

void test('each check stage is a node, in file order', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester'], CHECKS)));
  assert.deepEqual(checkNames(p), CHECK_IDS);
  const model = flowModel(ticket(null, []), p);
  assert.deepEqual(ids(model), ['coder', 'tester', 'merge', ...CHECK_IDS, 'land']);
});

void test('a failed check stage with its own id draws the arrow from that node', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester'], CHECKS)));
  const history = [
    round(1, 'soft', { stage: 'lint', roles: ['coder'] }),
    round(2, 'fail', { stage: 'ui-review', roles: ['tester'] }),
    round(3, 'running', { stage: 'build' }),
  ];
  const model = flowModel(ticket('test', history), p);
  assert.deepEqual(backs(model), ['R1 lint>coder soft', 'R2 ui-review>tester']);
});

void test('a landed ticket has every node of its pipeline done', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder'], CHECKS)));
  const done = ticket(null, [round(1, 'pass')], { state: 'Done', status: 'Done', phase: 'done' });
  const model = flowModel(done, p);
  assert.deepEqual(ids(model), ['coder', 'merge', ...CHECK_IDS, 'land']);
  assert.ok(model.nodes.every((n) => n.state === 'done'));
});

void test('a Tests: none ticket has no tester node, also with a pipeline of 3 workers', (t) => {
  const p = pipelineOf(runWith(t, pipeline(['coder', 'tester', 'docs'])));
  const model = flowModel(ticket(null, [], { noTests: true }), p);
  assert.deepEqual(ids(model), ['coder', 'docs', 'merge', 'gates', 'review', 'land']);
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
    const model = flowModel(ticket(null, []), p);
    assert.deepEqual(ids(model), ['coder', 'tester', 'merge', 'gates', 'review', 'land']);
  }
  assert.deepEqual(rolesAtWork(v), ['coder', 'tester']);
});

void test('each run has its own pipeline', (t) => {
  const v = runWith(t, pipeline(['coder', 'tester', 'docs']));
  assert.deepEqual(workerNames(pipelineOf(v, 'p200')), ['coder', 'tester', 'docs']);
  assert.deepEqual(workerNames(pipelineOf(v, 'p100')), ['coder', 'tester']);
});

void test('STEP_ROLES is gone from webui-agents.mjs', () => {
  const source = readFileSync(new URL('webui-agents.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /STEP_ROLES/u);
});

const exec = async () => {
  await setImmediate();
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-page-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** The inspector of ticket 316, on a copy of the fixture whose run p312 holds the pipeline `copy`. */
async function inspect(t, copy) {
  const root = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  const state = {
    phase: 'running',
    rounds: 1,
    step: 'code+test+docs',
    history: [round(1, 'running', { stage: 'build' })],
  };
  const run = { base: 'parent/312', pipeline: copy, tickets: { 316: state } };
  writeFileSync(path.join(swarm, 'p312.json'), JSON.stringify(run));
  writeFileSync(path.join(swarm, 'p312.log'), '10:00 START p312 base parent/312\n');
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t) });
  t.after(() => server.close());
  await server.loaded();
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url.replace(/\/$/u, '')}/#feature/312?sel=316`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const inspector = page.locator('#inspector');
  await inspector.waitFor({ state: 'visible' });
  return { inspector, errors };
}

/**
 * The box of a visible node. The flow is laid out again as the page settles, so a box that reads null at one
 * moment exists a moment later: sample again, up to a bound, rather than fail at the first null.
 */
async function boxWhenLaidOut(node, tries = 100) {
  const box = await node.boundingBox();
  if (box || tries === 0) {
    return box;
  }
  await new Promise((done) => setTimeout(done, 50));
  return boxWhenLaidOut(node, tries - 1);
}

void test(
  'the inspector draws 3 workers apart and the check stages in file order',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const roles = ['coder', 'tester', 'docs'];
    const { inspector, errors } = await inspect(t, pipeline(roles, CHECKS));
    const flow = inspector.getByRole('group', { name: /round flow/iu });
    const boxes = {};
    for await (const id of [...roles, 'merge', ...CHECK_IDS, 'land']) {
      const node = flow.getByLabel(new RegExp(`^${id}: `, 'u'));
      assert.equal(await node.count(), 1, id);
      // A box exists only once the node is laid out and visible; read it then, not at the first sample.
      await node.waitFor({ state: 'visible' });
      boxes[id] = await boxWhenLaidOut(node);
      assert.ok(boxes[id], `${id} has a box`);
    }
    const frame = await flow.boundingBox();
    const all = Object.entries(boxes);
    for (const [i, [id, a]] of all.entries()) {
      assert.ok(a.x >= frame.x - 1 && a.x + a.width <= frame.x + frame.width + 1, `${id} stays in the flow`);
      for (const [other, b] of all.slice(i + 1)) {
        const apart =
          a.x + a.width <= b.x + 1 ||
          b.x + b.width <= a.x + 1 ||
          a.y + a.height <= b.y + 1 ||
          b.y + b.height <= a.y + 1;
        assert.ok(apart, `${id} and ${other} do not overlap`);
      }
    }
    const order = ['merge', ...CHECK_IDS, 'land'].map((id) => boxes[id].x);
    assert.deepEqual(
      order,
      order.toSorted((a, b) => a - b),
      'the stages stand from left to right in file order',
    );
    assert.deepEqual(errors, []);
  },
);
