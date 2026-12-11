// The orchestrator in the hive, the lane head, the Feature head and the compact cells of the Map. The view model
// comes from `snapshot`, so these tests name none of its fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { FakeEl, frames } from '../../fixtures/view-dom.mjs';
import { snapshot } from '../model/webui-model.mjs';

const { hiveBar } = await import('../v2/shell/hive.mjs');
const mapView = await import('../v2/views/map/map.mjs');
const featureView = await import('../v2/views/feature/feature.mjs');

const DEAD_PID = 999_999_999;
const STATES = {
  turn: { pid: process.pid, result: false },
  idle: {},
  stopped: { result: false, stopped: true },
  dead: { result: false },
};

/** The record, stream and spend of the orchestrator of `parent`, as the Web UI server writes them. */
function writeOrch(root, parent, { pid = DEAD_PID, result = true, stopped = false, usd = 2.5 } = {}) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, `p${parent}-session.jsonl`);
  const session = `session-${parent}`;
  const tool = { type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'gh issue view 301' } };
  const lines = [
    { type: 'system', subtype: 'init', session_id: session },
    { type: 'assistant', message: { role: 'assistant', content: [tool] } },
    ...(result ? [{ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: session }] : []),
  ];
  writeFileSync(stream, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const now = new Date().toISOString();
  const record = { parent, pid, sessionId: session, stream, startedAt: now, provider: 'claude', model: 'opus' };
  writeFileSync(path.join(dir, `p${parent}.json`), JSON.stringify({ ...record, mode: 'orch', ledger: true, stopped }));
  const usage = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 };
  const spend = { t: now, key: `p${parent}`, role: 'orchestrator', model: 'opus', parent, provider: 'claude' };
  appendFileSync(
    path.join(root, '.claude', 'swarm', 'usage.jsonl'),
    `${JSON.stringify({ ...spend, sessionId: session, costUsd: usd, usage })}\n`,
  );
}

const board = (n) => ({
  parent: { n, title: `Feature ${n}`, state: 'OPEN', status: 'In progress' },
  children: [{ n: n + 1, title: 'A ticket', state: 'OPEN', status: 'Ready', planned: 'Sonnet', openBlockers: [] }],
});

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-cell-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  return root;
}

const alive = (pid) => pid === process.pid;

/** The model of the page: the snapshot of `root` with what the server adds. */
function modelOf(root, parents) {
  const model = snapshot(root, new Date(), { boards: parents.map((n) => board(n)), pidAlive: alive });
  return { ...model, webui: { selected: `p${parents[0]}`, ready: true, repo: 'acme/demo', orchestrators: [] } };
}

/** A model with the orchestrator of #300 in `state`. */
function stateModel(t, state) {
  const root = tempRoot(t);
  writeOrch(root, 300, STATES[state]);
  return modelOf(root, [300]);
}

/** A view element in the page. */
function page() {
  document.body.replaceChildren();
  const el = new FakeEl('div');
  document.body.append(el);
  return el;
}

const all = (el) => [el, ...el.children.flatMap((c) => all(c))];
const labelOf = (el) => `${el.getAttribute('aria-label') ?? ''} ${el.title}`;
const orchOrbs = (el) => all(el).filter((e) => e.tagName === 'CANVAS' && /orchestrator/iu.test(labelOf(e)));
const hiveOf = (view) => all(view).find((e) => e.getAttribute('aria-label') === 'Hive');
const buttons = (el) => all(el).filter((e) => e.tagName === 'BUTTON');
const hasLetter = (el, letter) => all(el).some((e) => e.textContent.trim() === letter);
const nav = (arg = '') => ({ arg, query: {}, go: () => {}, post: async () => {} });

/** The clock of the frames: each run starts long after the last, so no orb takes its speed from an earlier test. */
let clock = 0;

/** Run the animation loop of the orbs for some frames. */
async function animate(count = 6) {
  await sleep(20);
  clock += 10_000;
  for (let i = 1; i <= count; i++) {
    for (const frame of frames.splice(0)) {
      frame(clock + i * 100);
    }
  }
}

function bar(t, state) {
  const view = page();
  hiveBar(view, stateModel(t, state));
  return hiveOf(view);
}

for (const state of Object.keys(STATES)) {
  void test(`the hive shows the orchestrator cell with spend and last action: ${state}`, (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /·\s*\$2\.50/u);
    assert.match(hive.textContent, /Bash|gh issue view/u);
  });

  void test(`only a dead orchestrator has Bring back: ${state}`, (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /\$2\.50/u);
    const back = buttons(hive).filter((b) => /bring back/iu.test(b.textContent));
    assert.equal(back.length, state === 'dead' ? 1 : 0);
  });
}

void test('the orb of the cell animates during a turn', async (t) => {
  const [orb] = orchOrbs(bar(t, 'turn'));
  assert.ok(orb, 'no orchestrator orb');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

void test('the orb of an idle orchestrator drifts on, slowly', async (t) => {
  const [orb] = orchOrbs(bar(t, 'idle'));
  assert.ok(orb, 'no orchestrator orb');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

for (const state of ['stopped', 'dead']) {
  void test(`no orb animates for a ${state} orchestrator`, async (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /\$2\.50/u);
    // An orb that moved before slows to a halt, and then holds its frame.
    await animate(40);
    const painted = orchOrbs(hive).map((orb) => orb.paints);
    await animate();
    assert.deepEqual(
      orchOrbs(hive).map((orb) => orb.paints),
      painted,
    );
  });
}

const draw = (model) => {
  const view = page();
  hiveBar(view, model);
  return hiveOf(view).textContent;
};
const freeCells = (text) => text.split('free slot').length - 1;

void test('the orchestrator cell comes first and takes no slot', (t) => {
  const root = tempRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  writeFileSync(path.join(dir, 'p300.json'), JSON.stringify({ base: 'parent/300', slots: 2, tickets: {} }));
  writeFileSync(path.join(dir, 'p300.log'), '10:00 START parent #300\n');
  const live = () => {
    const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 300' };
    writeFileSync(path.join(dir, 'p300.alive'), JSON.stringify(beat));
    return modelOf(root, [300]);
  };
  const without = live();
  const before = draw(without);
  writeOrch(root, 300);
  const model = live();
  const text = draw(model);
  assert.equal(model.hive.free.length, without.hive.free.length);
  assert.deepEqual(model.run.slots, without.run.slots);
  assert.equal(freeCells(text), freeCells(before));
  assert.ok(text.includes('$2.50'), text);
  for (const later of ['slots', 'free slot']) {
    if (text.includes(later)) {
      assert.ok(text.indexOf('$2.50') < text.indexOf(later), `"${later}" comes before the orchestrator: ${text}`);
    }
  }
});

function lane(t, state) {
  const view = page();
  mapView.render(view, stateModel(t, state), nav());
  return all(view).find((e) => e.tagName === 'SECTION' && e.getAttribute('data-n') === '300');
}

void test('the lane shows the cell of its orchestrator, and its orb moves during a turn', async (t) => {
  const [orb] = orchOrbs(lane(t, 'turn'));
  assert.ok(orb, 'no orchestrator orb in the lane');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

for (const state of ['stopped', 'dead']) {
  void test(`the lane shows the cell of its orchestrator with a still orb: ${state}`, async (t) => {
    const el = lane(t, state);
    const [orb] = orchOrbs(el);
    assert.ok(orb, 'no orchestrator orb in the lane');
    assert.ok(!hasLetter(el, 'O'), 'the orb colour says the model, not a letter');
    assert.equal(el.getAttribute('data-orch'), state);
    await animate(40);
    const painted = orb.paints;
    await animate();
    assert.equal(orb.paints, painted);
  });
}

void test('the lane of a dead orchestrator says so and has Bring back', (t) => {
  const el = lane(t, 'dead');
  assert.match(el.textContent, /ended with no result/u);
  assert.ok(
    buttons(el).some((b) => b.textContent.trim() === 'Bring back'),
    el.textContent,
  );
});

void test('the Feature head has no Orchestrator button once there is one: its orb in the hive bar opens the chat', (t) => {
  const view = page();
  featureView.render(view, stateModel(t, 'turn'), nav('300'));
  const head = all(view).find((e) => e.tagName === 'HEADER');
  assert.deepEqual(
    buttons(head).filter((b) => /orchestrator/iu.test(`${labelOf(b)} ${b.textContent}`)),
    [],
    'the head still has the button',
  );
  const cell = all(view).find((e) => e.className === 'orch' && e.getAttribute('role') === 'button');
  assert.ok(cell, 'the orb has no button');
  assert.match(cell.getAttribute('aria-label'), /Orchestrator #300/u);
  assert.ok(
    all(cell).some((e) => e.tagName === 'CANVAS'),
    'no orb',
  );
});

const PARENTS = [300, 400, 500, 600];
const SPEND = ['$1.11', '$2.22', '$3.33', '$4.44'];

function mapLanes(t, { question = null, parents = PARENTS } = {}) {
  const root = tempRoot(t);
  for (const [i, n] of parents.entries()) {
    writeOrch(root, n, { usd: Number(SPEND[i].slice(1)) });
  }
  if (question) {
    const ask = path.join(root, '.claude', 'swarm', 'ask');
    mkdirSync(ask, { recursive: true });
    const request = { key: `p${question}`, text: 'Which one?', options: ['A', 'B'], since: new Date().toISOString() };
    writeFileSync(path.join(ask, 'q1.json'), JSON.stringify({ ...request, timeoutMin: null }));
  }
  const view = page();
  mapView.render(view, modelOf(root, parents), nav());
  const lanes = all(view).filter((e) => e.tagName === 'SECTION' && e.getAttribute('data-n'));
  return { view, lanes: new Map(lanes.map((e) => [Number(e.getAttribute('data-n')), e])) };
}

void test('each lane of the Map shows its own orchestrator, with its spend and one orb', (t) => {
  const { lanes } = mapLanes(t);
  for (const [i, n] of PARENTS.entries()) {
    const el = lanes.get(n);
    assert.ok(el, `no lane for #${n}`);
    assert.equal(orchOrbs(el).length, 1, el.textContent);
    assert.ok(el.textContent.includes(SPEND[i]), el.textContent);
    for (const other of SPEND.filter((usd) => usd !== SPEND[i])) {
      assert.ok(!el.textContent.includes(other), `#${n} shows the spend ${other} of another lane`);
    }
  }
});

void test('the Map has no hive bar under it when each orchestrator has its lane', (t) => {
  const { view } = mapLanes(t);
  assert.equal(
    view.children.filter((e) => e.getAttribute('aria-label') === 'Hive').length,
    0,
    'a hive bar is under the Map',
  );
});

void test('the lane of an orchestrator with an open question says that it needs the owner', (t) => {
  const quiet = mapLanes(t).lanes.get(300);
  const asking = mapLanes(t, { question: 300 }).lanes.get(300);
  assert.doesNotMatch(quiet.textContent, /needs you/u);
  assert.match(asking.textContent, /needs you/u);
});

// The orbs of the agents at their tickets on the Map.

const { featureGraph } = await import('../v2/views/map/mini-graph.mjs');

/** A feature with one ticket in progress, and a model whose hive has `agents` at work on it. */
function working(agents) {
  const ticket = { n: 301, title: 'A ticket', state: 'In progress', run: 'p300', blockedBy: [] };
  const feature = { n: 300, total: 1, tickets: [ticket] };
  const hive = { agents: agents.map((a) => ({ key: 'p300', ticket: 301, ...a })) };
  return { feature, model: { runs: [{ key: 'p300' }], hive, webui: { selected: null } } };
}

const nodeOf = (graph, n) => all(graph).find((e) => e.getAttribute('data-n') === String(n));
const orbsOf = (el) => all(el).filter((e) => e.tagName === 'CANVAS');

void test('the node of a ticket on the Map has one orb per agent at work on it', () => {
  const { feature, model } = working([
    { role: 'coder', model: 'sonnet' },
    { role: 'tester', model: 'haiku' },
  ]);
  const node = nodeOf(featureGraph(feature, undefined, model), 301);
  assert.deepEqual(
    orbsOf(node).map((orb) => labelOf(orb).trim().split(' ')[1]),
    ['coder', 'tester'],
  );
});

void test('the node of a ticket with no agent has no orb, and a dead runner has none at work', () => {
  const idle = working([]);
  assert.equal(orbsOf(nodeOf(featureGraph(idle.feature, undefined, idle.model), 301)).length, 0);
  const dead = working([{ role: 'coder', model: 'sonnet' }]);
  dead.model.runs[0].died = true;
  assert.equal(orbsOf(nodeOf(featureGraph(dead.feature, undefined, dead.model), 301)).length, 0);
});

void test('the node of a ticket on the Map has its phase track, with the phase at work active', () => {
  const { feature, model } = working([{ role: 'coder', model: 'sonnet' }]);
  const node = nodeOf(featureGraph(feature, undefined, model), 301);
  const cells = all(node).filter((e) => e.tagName === 'I');
  assert.ok(cells.length >= 3, `${cells.length} cells`);
  assert.equal(cells.filter((e) => e.className === 'active').length, 1);
});
