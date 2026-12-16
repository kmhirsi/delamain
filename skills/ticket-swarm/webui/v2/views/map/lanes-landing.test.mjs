// The PR node and the lane chip on the Map show the landing steps of a feature (#110, #324).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxModel } from '../../../inbox/webui-inbox.mjs';
import { catchUpBanner, laneInfo } from './lanes.mjs';
import { featureGraph, wholeGraph } from './mini-graph.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const MINUTE = 60e3;

/** A landing record: in its step for `since` ms, with a beat `beat` ms old at `now`. */
function record(step, state, { since = MINUTE, beat = 5e3, checks = [], reason = null, now = NOW.getTime() } = {}) {
  const at = (ms) => new Date(now - ms).toISOString();
  return { parent: 7, step, state, since: at(since), beat: at(beat), checks, reason };
}

const CHECKS = [
  { name: 'test', bucket: 'pass' },
  { name: 'lint', bucket: 'pass' },
  { name: 'build', bucket: 'pending' },
];

/** A feature whose tickets are all done and whose PR is open. */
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

// --- the node and the chip --------------------------------------------------------------------------

/** Just enough of a DOM element to build a graph and read what a person sees. */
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
    // only the class selectors the gate mark uses (".arc", ".gate-text", ".gate-sub")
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

function fakeDom(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: element, createElementNS: element };
  t.after(() => {
    globalThis.document = before;
  });
}

const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(' '));
const titles = (node) =>
  typeof node === 'string' ? [] : [node.attrs.get('title'), ...node.children.flatMap(titles)].filter(Boolean);
const dump = (node) =>
  typeof node === 'string' ? node : { attrs: [...node.attrs], children: node.children.map(dump) };

/** The "PR to main" node of a graph. */
function landOf(graph) {
  const node = graph.children.find((child) => /^\s*PR (?:to main|#)/u.test(textOf(child).trim()));
  assert.ok(node, 'the graph has no PR node');
  return node;
}

const live = (over) => record(over.step, over.state, { now: Date.now(), ...over });

const GRAPHS = [
  ['Map', featureGraph],
  ['Feature view', wholeGraph],
];

for (const [name, graph] of GRAPHS) {
  void test(`the PR node of the ${name} shows the step and its age`, (t) => {
    fakeDom(t);
    const landing = live({ step: 'ci', state: 'run', since: 4 * MINUTE + 5e3, checks: CHECKS });
    assert.match(textOf(landOf(graph(feature(landing)))), /CI 2\/3 · 4 min/u);
  });

  void test(`the PR node of the ${name} has the reason of a held landing as tooltip`, (t) => {
    fakeDom(t);
    const reason = 'the PR is not mergeable (CONFLICTING): settle its conflicts';
    const node = landOf(graph(feature(live({ step: 'ci', state: 'held', reason }))));
    assert.match(textOf(node), /\bheld\b/u);
    assert.ok(
      titles(node).some((title) => title.includes(reason)),
      `no tooltip with the reason: ${JSON.stringify(titles(node))}`,
    );
  });
}

for (const [name, graph] of GRAPHS) {
  void test(`the PR node of the ${name} reads "tests passed" for done tests, with no age`, (t) => {
    fakeDom(t);
    const landing = live({ step: 'tests', state: 'done', since: 190 * MINUTE, beat: 190 * MINUTE });
    const text = textOf(landOf(graph(feature(landing))));
    assert.match(text, /tests passed/u);
    assert.doesNotMatch(text, /\bmin\b/u);
  });
}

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
    textOf(landOf(featureGraph(f)))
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
    assert.deepEqual(dump(landOf(featureGraph(withOld))), dump(landOf(featureGraph(without))));
    assert.deepEqual(laneInfo(withOld, {}).chip, laneInfo(without, {}).chip);
  }
});

// --- end gates on the PR node (#324) ------------------------------------------------------------------

const END_GATE = { mode: 'count', pct: 62, done: 31, total: 50, cmd: 'npm test', i: 1, of: 1, eta: 180e3 };
const endState = (over) => ({
  phase: 'running',
  base: 'parent/7',
  sha: 'abc1234',
  since: new Date().toISOString(),
  ms: 0,
  ...over,
});

for (const [name, graph] of GRAPHS) {
  void test(`the PR node of the ${name} shows the full suite and its time left while it runs`, (t) => {
    fakeDom(t);
    const f = { ...feature(null), endGates: endState({ gate: END_GATE }) };
    const text = textOf(landOf(graph(f)));
    assert.match(text, /full suite/u);
    assert.match(text, /62%/u);
    assert.match(text, /~3m( 0s)? left/u);
  });

  void test(`the PR node of the ${name} reads "full suite passed" with its time`, (t) => {
    fakeDom(t);
    const f = { ...feature(null), endGates: endState({ phase: 'passed', ms: 252e3 }) };
    assert.match(textOf(landOf(graph(f))), /full suite passed · 4m 12s/u);
  });

  void test(`the PR node of the ${name} reads "full suite failed" with the tail as tooltip`, (t) => {
    fakeDom(t);
    const f = {
      ...feature(null),
      endGates: endState({ phase: 'failed', ms: 9e4, failedCmd: 'npm test', tail: 'not ok 3 - the thing' }),
    };
    const node = landOf(graph(f));
    assert.match(textOf(node), /full suite failed: npm test/u);
    assert.ok(
      titles(node).some((title) => title.includes('not ok 3 - the thing')),
      `no tooltip with the tail: ${JSON.stringify(titles(node))}`,
    );
  });

  void test(`the PR node of the ${name} keeps its four land-bars with end gates`, (t) => {
    fakeDom(t);
    const landing = live({ step: 'tests', state: 'run' });
    const f = { ...feature(landing), endGates: endState({ gate: END_GATE }) };
    const bars = (n) =>
      typeof n === 'string' ? 0 : (n.attrs.has('data-bar') ? 1 : 0) + n.children.reduce((a, c) => a + bars(c), 0);
    assert.equal(bars(landOf(graph(f))), 4);
  });
}

// --- the catch-up banner on the Map -----------------------------------------------------------------

// The step marks: each keeps its step state as data-s.
const dotsOf = (node) =>
  typeof node === 'string' ? [] : [...(node.attrs.has('data-s') ? [node] : []), ...node.children.flatMap(dotsOf)];
const stateOf = (dot) => [...dot.attrs.values()].join(' ');

const bannerOf = (t, catchUp) => {
  fakeDom(t);
  return catchUpBanner(catchUp);
};

void test('a running catch-up banner has 8 dots: done ones, one running, and the step with its time', (t) => {
  const el = bannerOf(t, {
    phase: 'gates',
    steps: [
      { step: 'merging', ms: 4000 },
      { step: 'gates', at: '2026-11-20T11:58:50.000Z' },
    ],
  });
  const dots = dotsOf(el);
  assert.equal(dots.length, 8);
  assert.equal(dots.filter((d) => /\brun\b/u.test(stateOf(d))).length, 1);
  assert.match(stateOf(dots[4]), /\brun\b/u);
  assert.match(stateOf(dots[0]), /\bdone\b/u);
  assert.match(textOf(el), /Gates/u);
  assert.doesNotMatch(textOf(el), /catching up/u);
});

void test('a banner of a re-sync says the pass', (t) => {
  const el = bannerOf(t, { phase: 'resync', pass: 2, steps: [{ step: 'gates', ms: 1000 }, { step: 'resync' }] });
  assert.match(textOf(el), /pass 2/u);
});

for (const phase of ['failed', 'died']) {
  void test(`a ${phase} catch-up banner is red and names the step that failed`, (t) => {
    const el = bannerOf(t, { phase, steps: [{ step: 'merging', ms: 1000 }, { step: 'gates' }] });
    assert.match(JSON.stringify(dump(el)), /red|fail/u);
    assert.match(textOf(el), /Gates/u);
  });
}
