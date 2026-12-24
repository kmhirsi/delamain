import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxModel } from '../../../inbox/webui-inbox.mjs';
import { laneInfo } from './lanes.mjs';
import { wholeGraph } from './mini-graph.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const MINUTE = 60e3;

function record(step, state, { since = MINUTE, beat = 5e3, checks = [], reason = null, now = NOW.getTime() } = {}) {
  const at = (ms) => new Date(now - ms).toISOString();
  return { parent: 7, step, state, since: at(since), beat: at(beat), checks, reason };
}

const CHECKS = [
  { name: 'test', bucket: 'pass' },
  { name: 'lint', bucket: 'pass' },
  { name: 'build', bucket: 'pending' },
];

const feature = (landing, over = {}) => ({
  n: 7,
  title: 'Feature',
  pr: { n: 9, url: 'https://x/pull/9', state: 'OPEN' },
  base: 'parent/7',
  done: 1,
  total: 1,
  costUsd: 0,
  lane: 'pr',
  tickets: [{ n: 8, title: 'Child', state: 'Done', blockedBy: [], openBlockers: [] }],
  landing,
  ...over,
});

const inboxOf = (f) => inboxModel({ features: { features: [f], loose: [] }, now: NOW });

for (const [step, state] of [
  ['catchup', 'run'],
  ['tests', 'run'],
  ['ci', 'run'],
]) {
  void test(`while the landing runs ${step}, the lane asks nothing of you`, () => {
    const f = feature(record(step, state));
    const inbox = inboxOf(f);
    assert.equal(laneInfo(f, { inbox }).needs, 0);
  });
}

function element() {
  const attrs = new Map();
  const children = [];
  const el = {
    attrs,
    children,
    style: { setProperty() {} },
    setAttribute: (name, value) => attrs.set(name, String(value)),
    getAttribute: (name) => attrs.get(name) ?? null,
    removeAttribute: (name) => attrs.delete(name),
    append: (...kids) => children.push(...kids),
    addEventListener: () => {},
    querySelector(selector) {
      const name = selector.replace(/^\./u, '');
      const find = (node) => {
        for (const child of node.children) {
          if (typeof child === 'string') {
            continue;
          }
          if ((child.attrs.get('class') ?? '').split(/\s+/u).includes(name)) {
            return child;
          }
          const deeper = find(child);
          if (deeper) {
            return deeper;
          }
        }
        return null;
      };
      return find(el);
    },
  };
  Object.defineProperty(el, 'textContent', {
    get: () => el.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''),
    set: (value) => {
      el.children.splice(0, el.children.length, String(value));
    },
  });
  return el;
}

const nothing = () => {};
const PAGE = {
  document: {
    visibilityState: 'visible',
    createElement: element,
    createElementNS: element,
    addEventListener: nothing,
  },
  matchMedia: () => ({ matches: false, addEventListener: nothing }),
  MutationObserver: class {
    observe() {}
  },
  requestAnimationFrame: () => 1,
};

function fakeDom(t) {
  const before = Object.keys(PAGE).map((name) => [name, globalThis[name]]);
  Object.assign(globalThis, PAGE);
  t.after(() => {
    Object.assign(globalThis, Object.fromEntries(before));
  });
}

const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(' '));
const titles = (node) =>
  typeof node === 'string' ? [] : [node.attrs.get('title'), ...node.children.flatMap(titles)].filter(Boolean);
const dump = (node) =>
  typeof node === 'string' ? node : { attrs: [...node.attrs], children: node.children.map(dump) };

function landOf(graph) {
  const node = graph.children.find((child) => /^\s*PR (?:to main|#)/u.test(textOf(child).trim()));
  assert.ok(node, 'the graph has no PR node');
  return node;
}

const live = (over) => record(over.step, over.state, { now: Date.now(), ...over });

void test('the PR node shows the step and its age', (t) => {
  fakeDom(t);
  const landing = live({ step: 'ci', state: 'run', since: 4 * MINUTE + 5e3, checks: CHECKS });
  assert.match(textOf(landOf(wholeGraph(feature(landing)))), /CI 2\/3 · 4 min/u);
});

void test('the PR node has the reason of a held landing as tooltip', (t) => {
  fakeDom(t);
  const reason = 'the PR is not mergeable (CONFLICTING): settle its conflicts';
  const node = landOf(wholeGraph(feature(live({ step: 'ci', state: 'held', reason }))));
  assert.match(textOf(node), /\bheld\b/u);
  assert.ok(
    titles(node).some((title) => title.includes(reason)),
    `no tooltip with the reason: ${JSON.stringify(titles(node))}`,
  );
});

void test('the PR node reads "tests passed" for done tests, with no age', (t) => {
  fakeDom(t);
  const landing = live({ step: 'tests', state: 'done', since: 190 * MINUTE, beat: 190 * MINUTE });
  const text = textOf(landOf(wholeGraph(feature(landing))));
  assert.match(text, /tests passed/u);
  assert.doesNotMatch(text, /\bmin\b/u);
});

for (const [name, landing, text, tone] of [
  ['waiting for CI', { step: 'ci', state: 'run' }, 'waiting for CI', null],
  ['held', { step: 'ci', state: 'held', reason: 'CI failed (test)' }, 'held', 'red'],
  ['with a failed step', { step: 'tests', state: 'failed', reason: 'gate failed' }, 'held', 'red'],
  ['with a died runner', { step: 'ci', state: 'run', beat: 3 * MINUTE }, 'held', 'red'],
]) {
  void test(`the lane chip of a landing that is ${name} reads "${text}", also in place of "live"`, () => {
    const f = feature(live(landing));
    for (const runs of [[], [{ key: 'p7', live: true }]]) {
      const { chip } = laneInfo(f, { runs });
      assert.equal(chip.text, text);
      if (tone) {
        assert.equal(chip.tone, tone);
      }
    }
  });
}

void test('with no landing record the node and the chip are as before', (t) => {
  fakeDom(t);
  const f = feature(null);
  assert.equal(
    textOf(landOf(wholeGraph(f)))
      .replaceAll(/\s+/gu, ' ')
      .trim(),
    'PR #9 ready for review',
  );
  assert.deepEqual(laneInfo(f, {}).chip, { tone: 'purple', text: 'PR #9 waits for you' });
});

void test('while a ticket is open, an old record changes neither the node nor the chip', (t) => {
  fakeDom(t);
  const open = {
    pr: null,
    done: 0,
    lane: 'live',
    tickets: [{ n: 8, title: 'Child', state: 'running', blockedBy: [], openBlockers: [] }],
  };
  for (const landing of [
    live({
      step: 'ci',
      state: 'held',
      reason: 'CI failed (test)',
      since: 60 * MINUTE,
      beat: 60 * MINUTE,
    }),
    live({ step: 'tests', state: 'run', since: 60 * MINUTE, beat: 60 * MINUTE }),
  ]) {
    const without = feature(null, open);
    const withOld = feature(landing, open);
    assert.deepEqual(dump(landOf(wholeGraph(withOld))), dump(landOf(wholeGraph(without))));
    assert.deepEqual(laneInfo(withOld, {}).chip, laneInfo(without, {}).chip);
  }
});

const END_GATE = { mode: 'count', pct: 62, done: 31, total: 50, cmd: 'npm test', i: 1, of: 1, eta: 180e3 };
const endState = (over) => ({
  phase: 'running',
  base: 'parent/7',
  sha: 'abc1234',
  since: new Date().toISOString(),
  ms: 0,
  ...over,
});

void test('the PR node shows the full suite and its time left while it runs', (t) => {
  fakeDom(t);
  const f = { ...feature(null), endGates: endState({ gate: END_GATE }) };
  const text = textOf(landOf(wholeGraph(f)));
  assert.match(text, /full suite/u);
  assert.match(text, /62%/u);
  assert.match(text, /~3m( 0s)? left/u);
});

void test('the PR node reads "full suite passed" with its time', (t) => {
  fakeDom(t);
  const f = { ...feature(null), endGates: endState({ phase: 'passed', ms: 252e3 }) };
  assert.match(textOf(landOf(wholeGraph(f))), /full suite passed · 4m 12s/u);
});

void test('the PR node reads "full suite failed" with the tail as tooltip', (t) => {
  fakeDom(t);
  const f = {
    ...feature(null),
    endGates: endState({ phase: 'failed', ms: 9e4, failedCmd: 'npm test', tail: 'not ok 3 - the thing' }),
  };
  const node = landOf(wholeGraph(f));
  assert.match(textOf(node), /full suite failed: npm test/u);
  assert.ok(
    titles(node).some((title) => title.includes('not ok 3 - the thing')),
    `no tooltip with the tail: ${JSON.stringify(titles(node))}`,
  );
});

void test('the PR node keeps its four land-bars with end gates', (t) => {
  fakeDom(t);
  const landing = live({ step: 'tests', state: 'run' });
  const f = { ...feature(landing), endGates: endState({ gate: END_GATE }) };
  const bars = (n) =>
    typeof n === 'string' ? 0 : (n.attrs.has('data-bar') ? 1 : 0) + n.children.reduce((a, c) => a + bars(c), 0);
  assert.equal(bars(landOf(wholeGraph(f))), 4);
});
