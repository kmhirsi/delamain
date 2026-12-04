// The round flow of a ticket: the swarm loop as a graph (SPEC section 4.10). A ticket with the line
// `Tests: none` reaches the view model as `noTests: true`.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { flowModel } from './v2/flow.mjs';

const IDS = ['coder', 'tester', 'merge', 'gates', 'review', 'land'];
const STAGE_OF = { code: 'build', 'code+test': 'build', merger: 'merge', squash: null };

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

/** A ticket at `step` of round 1. The landing starts after the round passed. */
const first = (step, agents = [], more = {}) => {
  const verdict = step === 'squash' ? 'pass' : 'running';
  const stage = STAGE_OF[step] === undefined ? step : STAGE_OF[step];
  return ticket(step, [round(1, verdict, { stage, agents })], more);
};

/** The states of the nodes, in the order of the nodes: `id:state`. */
const states = (t) =>
  flowModel(t)
    .nodes.map(({ id, state }) => `${id}:${state}`)
    .join(' ');

const row = (words) =>
  words
    .split(' ')
    .map((state, i) => `${IDS[i]}:${state}`)
    .join(' ');

const backs = (t) =>
  flowModel(t)
    .backs.map(({ from, to, round: n, soft }) => `R${n} ${from}>${to}${soft ? ' soft' : ''}`)
    .toSorted();

void test('a ticket with no round yet has the 6 nodes to do and no arrow', () => {
  const t = ticket(null, [], { state: 'Ready', status: 'Ready', phase: null, run: null, tier: null });
  assert.equal(states(t), row('todo todo todo todo todo todo'));
  assert.deepEqual(backs(t), []);
});

void test('each runner step has its active node; earlier nodes are done and later ones to do', () => {
  for (const [step, want] of [
    ['merge', 'done done active todo todo todo'],
    ['merger', 'done done active todo todo todo'],
    ['gates', 'done done done active todo todo'],
    ['review', 'done done done done active todo'],
    ['squash', 'done done done done done active'],
  ]) {
    assert.equal(states(first(step, ['coder', 'tester'])), row(want), step);
  }
});

void test('coder and tester are active side by side; the one that finished is done', () => {
  assert.equal(states(first('code+test')), row('active active todo todo todo todo'));
  assert.equal(states(first('code+test', ['tester'])), row('active done todo todo todo todo'));
});

void test('a ticket that landed has every node done and no arrow', () => {
  const passed = round(1, 'pass', { agents: ['coder', 'tester', 'reviewer'] });
  const t = ticket(null, [passed], { state: 'Done', status: 'Done', phase: 'done' });
  assert.equal(states(t), row('done done done done done done'));
  const named = ticket('squash', [round(1, 'pass', { roles: ['coder'] })]);
  assert.deepEqual(backs(named), [], 'a passed round draws no arrow');
});

void test('a worker that the findings do not name is not rerun, also in later steps', () => {
  const noTester = round(1, 'fail', { stage: 'review', roles: ['coder'], agents: ['coder', 'tester', 'reviewer'] });
  const build = ticket('code', [noTester, round(2, 'running', { stage: 'build' })]);
  assert.equal(states(build), row('active skip todo todo todo todo'));
  const noCoder = round(1, 'fail', { stage: 'review', roles: ['tester'], agents: ['coder', 'tester', 'reviewer'] });
  const review = ticket('review', [noCoder, round(2, 'running', { stage: 'review', agents: ['tester'] })]);
  assert.equal(states(review), row('skip done done done active todo'));
});

void test('each failed round draws an arrow from its stage to each role of its findings', () => {
  const history = [
    round(1, 'fail', { stage: 'review', roles: ['coder', 'tester', 'coder'] }),
    round(2, 'soft', { stage: 'gates', roles: ['coder'] }),
    round(3, 'running', { stage: 'build' }),
  ];
  assert.deepEqual(backs(ticket('code', history)), ['R1 review>coder', 'R1 review>tester', 'R2 gates>coder soft']);
});

void test('a ticket with Tests: none has no tester node and no arrow to one', () => {
  const failed = round(1, 'fail', { stage: 'review', roles: ['tester', 'coder'] });
  const t = ticket('code', [failed, round(2, 'running', { stage: 'build' })], { noTests: true });
  assert.deepEqual(
    flowModel(t).nodes.map((n) => n.id),
    IDS.filter((id) => id !== 'tester'),
  );
  assert.deepEqual(backs(t), ['R1 review>coder']);
});

const exec = async () => {
  await setImmediate();
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-flow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

let chrome = null;

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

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
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

/** The page on a copy of the fixture whose run p312 holds ticket 316 as `state`. */
async function open(t, { state = { phase: 'running' }, hash = '' } = {}) {
  const root = tempDir(t);
  cpSync(path.join(import.meta.dirname, '..', 'fixtures', 'webui'), root, { recursive: true });
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  writeFileSync(path.join(swarm, 'p312.json'), JSON.stringify({ base: 'parent/312', tickets: { 316: state } }));
  writeFileSync(path.join(swarm, 'p312.log'), '10:00 START p312 base parent/312\n');
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t) });
  t.after(() => server.close());
  await server.loaded();
  chrome ??= launch();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url.replace(/\/$/u, '')}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, errors };
}

const oneLine = (text) => text.replaceAll(/\s+/gu, ' ');

/** Draws `roundFlow(subject)` in a box of `width` px. Returns its text and the span of its visible parts. */
async function draw(page, subject, { width = 400, wide = false } = {}) {
  await page.evaluate(
    async (arg) => {
      // A URL of the Web UI server, not a file path: a literal here is an unresolved import to the dead-code gate.
      const { roundFlow } = await import(arg.url);
      document.querySelector('#flow-box')?.remove();
      const el = document.createElement('div');
      el.id = 'flow-box';
      el.style.cssText = `position:fixed;left:0;top:0;z-index:9999;width:${arg.width}px`;
      el.append(roundFlow(arg.subject, { wide: arg.wide }));
      document.body.append(el);
    },
    { subject, width, wide, url: '/v2/flow.mjs' },
  );
  const box = page.locator('#flow-box');
  const span = await box.evaluate((el) => {
    const { left } = el.getBoundingClientRect();
    const all = [...el.firstElementChild.querySelectorAll('*')];
    const rects = all.map((part) => part.getBoundingClientRect());
    const parts = rects.filter((r) => r.width > 0 && r.height > 0);
    return { left: Math.min(...parts.map((r) => r.left)) - left, right: Math.max(...parts.map((r) => r.right)) - left };
  });
  const text = await box.textContent();
  return { box, ...span, text: oneLine(text) };
}

void test('each node of an agent at work has its orb; other nodes have none', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  for (const [step, roles] of [
    ['code+test', ['coder', 'tester']],
    ['merger', ['merger']],
    ['gates', []],
    ['review', ['reviewer']],
  ]) {
    const { box, text } = await draw(page, first(step));
    for (const id of IDS) {
      assert.match(text, new RegExp(id, 'iu'), step);
    }
    assert.equal(await box.locator('canvas').count(), roles.length, step);
    for (const role of roles) {
      assert.equal(await box.getByRole('img', { name: new RegExp(`sonnet ${role}`, 'iu') }).count(), 1, role);
    }
  }
  assert.deepEqual(errors, []);
});

void test('the graph shows not rerun, each arrow with round and mark, and no unused tester', OPTIONS, async (t) => {
  const { page } = await open(t);
  const history = [
    round(1, 'fail', { stage: 'review', roles: ['coder'] }),
    round(2, 'soft', { stage: 'gates', roles: ['coder'] }),
    round(3, 'running', { stage: 'build' }),
  ];
  const { box, text } = await draw(page, ticket('code', history));
  assert.equal(await box.getByRole('img', { name: /tester.*not rerun/iu }).count(), 1);
  assert.match(text, /R1 ?✕/u);
  assert.match(text, /R2 ?≈/u);
  const alone = await draw(page, first('code', [], { noTests: true }));
  assert.match(alone.text, /coder/iu);
  assert.doesNotMatch(alone.text, /tester/iu);
});

void test('the graph fits the inspector width and a full width', OPTIONS, async (t) => {
  const { page } = await open(t);
  const failed = round(1, 'fail', { stage: 'review', roles: ['coder', 'tester'] });
  const subject = ticket('code+test', [failed, round(2, 'running', { stage: 'build' })]);
  for (const [width, wide] of [
    [360, false],
    [800, true],
    [1200, true],
  ]) {
    const { left, right } = await draw(page, subject, { width, wide });
    const at = `${width} px, wide ${wide}: from ${left} to ${right}`;
    assert.ok(left >= -1 && right <= width + 1, `nothing leaves the box at ${at}`);
    if (wide) {
      // A very wide place may cap the graph, so ask for no more than the share of an 800 px one.
      assert.ok(right - left >= Math.min(width, 800) * 0.75, `the graph uses the width at ${at}`);
    }
  }
});

/** The text of the inspector of ticket 316 as the run holds it. */
async function inspect(t, state) {
  const { page, errors } = await open(t, { state, hash: '#feature/312?sel=316' });
  const inspector = page.locator('#inspector');
  await inspector.waitFor({ state: 'visible' });
  const text = await inspector.textContent();
  assert.deepEqual(errors, []);
  return { inspector, text: oneLine(text) };
}

const FAILED = round(1, 'fail', { stage: 'review', roles: ['coder'], agents: ['coder', 'tester', 'reviewer'] });
const RUNNING = {
  phase: 'running',
  rounds: 2,
  step: 'code',
  history: [FAILED, round(2, 'running', { stage: 'build' })],
};

void test('the running round in the inspector shows its round flow', OPTIONS, async (t) => {
  const { inspector, text } = await inspect(t, RUNNING);
  assert.equal(await inspector.getByRole('img', { name: /tester.*not rerun/iu }).count(), 1);
  assert.match(text, /R1 ?✕/u);
  assert.match(text, /land/iu);
});

void test('the inspector flow of a Tests: none ticket has no tester', OPTIONS, async (t) => {
  const { text } = await inspect(t, {
    ...RUNNING,
    rounds: 1,
    noTests: true,
    history: [round(1, 'running', { stage: 'build' })],
  });
  assert.match(text, /land/iu);
  assert.doesNotMatch(text, /tester/iu);
});

void test('a ticket with no running round shows no round flow', OPTIONS, async (t) => {
  const { inspector, text } = await inspect(t, { phase: 'blocked', rounds: 1, reason: 'stopped', history: [FAILED] });
  assert.equal(await inspector.getByRole('group', { name: /round flow/iu }).count(), 0);
  assert.doesNotMatch(text, /R1 ?✕/iu);
});
