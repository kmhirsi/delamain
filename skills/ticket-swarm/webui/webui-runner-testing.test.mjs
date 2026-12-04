// The status bar and the ticket node say when the runner tests a ticket at the gates with no agent at work. SPEC 4.4.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusTexts } from './v2/status.mjs';
import { ticketNode } from './v2/node.mjs';

const AT = '2026-11-29T10:00:00.000Z';

/** A Ready ticket of the view model with the fields in `over`. */
const ticket = (n, over = {}) => {
  const base = { n, title: `Ticket ${n}`, state: 'Ready', status: 'Ready', planned: 'sonnet', round: 0, costUsd: 0 };
  const empty = { phase: null, run: null, tier: null, step: null, stepAt: null, reason: null };
  return { ...base, ...empty, blockedBy: [], openBlockers: [], history: [], ...over };
};

/** A ticket of the live run `p200` at the gates, in round 1, with no agent at work. */
const atGates = (n, over = {}) =>
  ticket(n, {
    state: 'running',
    status: 'In progress',
    phase: 'running',
    run: 'p200',
    round: 1,
    step: 'gates',
    stepAt: AT,
    history: [{ round: 1, tier: { model: 'sonnet', effort: 'medium' }, verdict: 'running', startedAt: AT }],
    ...over,
  });

/** A ticket of the live run `p200` at the code and test step. */
const atBuild = (n) => atGates(n, { step: 'code+test' });

/** A view model with `tickets` on the selected live run `p200`, `agents` at work and `free` free slots. */
const model = ({ tickets = [], agents = 0, free = 2, live = true } = {}) => ({
  status: { live: 1, agents, free, usage: null, spendToday: 0, spendPerHour: 0, lastEvent: null, lead: 'blue' },
  provider: { displayName: 'Claude Code', mode: 'auto', capabilities: { proactiveUsage: false } },
  runs: [{ key: 'p200', base: 'parent/200', live, died: false, old: false, pause: null }],
  run: { key: 'p200', base: 'parent/200', live, tickets },
  features: [],
  inbox: [],
  hive: { agents: [], free: [] },
  webui: { selected: 'p200', ready: true, read: {} },
});

test('one ticket at the gates with no agent reads as runner testing, then the free slots', () => {
  const texts = statusTexts(model({ tickets: [atGates(201)], agents: 0, free: 2 }));
  assert.equal(texts.agents, 'runner testing #201 · 2 free slots');
});

test('two tickets at the gates both show their numbers', () => {
  const texts = statusTexts(model({ tickets: [atGates(201), atGates(202)], agents: 0, free: 2 }));
  assert.equal(texts.agents, 'runner testing #201, #202 · 2 free slots');
});

test('a ticket at the gates with zero free slots still reads the slots', () => {
  const texts = statusTexts(model({ tickets: [atGates(201)], agents: 0, free: 0 }));
  assert.equal(texts.agents, 'runner testing #201 · 0 free slots');
});

test('with an agent running the segment reads as before, even with a ticket at the gates', () => {
  const texts = statusTexts(model({ tickets: [atGates(201)], agents: 1, free: 1 }));
  assert.equal(texts.agents, '1 agent · 1 free slot');
});

test('with no ticket at the gates the segment reads as before', () => {
  const texts = statusTexts(model({ tickets: [atBuild(201)], agents: 0, free: 2 }));
  assert.equal(texts.agents, '0 agents · 2 free slots');
});

test('a ticket at the gates of a run that is not live does not count', () => {
  const dead = atGates(201, { run: 'p300' });
  const texts = statusTexts({
    ...model({ tickets: [dead], agents: 0, free: 2 }),
    runs: [{ key: 'p300', base: 'parent/300', live: false, died: false, old: false, pause: null }],
    run: { key: 'p300', base: 'parent/300', live: false, tickets: [dead] },
    webui: { selected: 'p300', ready: true, read: {} },
  });
  assert.equal(texts.agents, '0 agents · 2 free slots');
});

// A minimal element tree: enough for `h()` to build a node and for the test to read its text back.
class FakeEl {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.style = {};
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  append(...kids) {
    this.children.push(...kids.map((kid) => (typeof kid === 'string' || typeof kid === 'number' ? String(kid) : kid)));
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  addEventListener() {}

  removeEventListener() {}

  replaceChildren(...kids) {
    this.children = [];
    this.append(...kids);
  }
}

const text = (el) => (typeof el === 'string' ? el : el.children.map((kid) => text(kid)).join(''));

function withFakeDocument(t, fn) {
  const before = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
  };
  t.after(() => {
    globalThis.document = before;
  });
  return fn();
}

const nodeOf = (t, ticketValue) =>
  withFakeDocument(t, () =>
    ticketNode(ticketValue, {
      feature: { n: 200, tickets: [ticketValue] },
      model: model({ tickets: [ticketValue], agents: 0, free: 2 }),
      selected: null,
    }),
  );

test('a ticket at the gates is marked testing on its node', (t) => {
  const node = nodeOf(t, atGates(201));
  assert.match(text(node), /testing/u);
});

test('a ticket at the code and test step is not marked testing on its node', (t) => {
  const node = nodeOf(t, atBuild(201));
  assert.doesNotMatch(text(node), /testing/u);
});
