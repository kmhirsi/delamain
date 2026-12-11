// The hive in the lane of the Map and in the Feature view: the runner cells and the wait cells of a catch-up run, and
// the label of its stepper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FakeEl } from '../../fixtures/view-dom.mjs';
import { snapshot } from '../model/webui-model.mjs';

const mapView = await import('../v2/views/map/map.mjs');
const featureView = await import('../v2/views/feature/feature.mjs');

const board = (n) => ({
  parent: { n, title: `Feature ${n}`, state: 'OPEN', status: 'In progress' },
  children: [{ n: n + 1, title: 'A ticket', state: 'OPEN', status: 'Ready', planned: 'Sonnet', openBlockers: [] }],
});

const KEY = 'p300-catchup';
const SINCE = new Date(Date.now() - 60e3).toISOString();

/** The gate the runner of #318 is in: the unit tests, 62 of 100 done. */
const GATE = {
  mode: 'count',
  pct: 62,
  done: 62,
  total: 100,
  cmd: 'npm run test:unit',
  i: 1,
  of: 1,
  elapsedMs: 3e4,
  recent: [],
  end: null,
};

/** The page model: #300 with its catch-up run live and selected, one runner testing #318 and one agent waiting. */
function catchupModel(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'map-lane-hive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const base = snapshot(root, new Date(), { boards: [board(300)], pidAlive: (pid) => pid === process.pid });
  const lockWait = { name: 'gates', since: SINCE, ahead: 1 };
  return {
    ...base,
    webui: { selected: KEY, ready: true, repo: 'acme/demo', orchestrators: [] },
    run: {
      live: true,
      slots: { now: 2, pending: null, max: 8 },
      agents: [{ ticket: 315, role: 'tester', state: 'lock' }],
      tickets: [],
    },
    hive: {
      ...base.hive,
      agents: [{ key: KEY, ticket: 315, role: 'tester', model: 'sonnet', tool: null, lockWait }],
      free: [{ key: KEY, next: null }],
      runners: [{ key: KEY, parent: 300, ticket: 318, label: 'gates', gate: GATE }],
      waits: [{ ticket: 315, by: 'agent', ahead: 1, since: SINCE }],
    },
  };
}

const page = () => {
  document.body.replaceChildren();
  const el = new FakeEl('div');
  document.body.append(el);
  return el;
};
const all = (el) => [el, ...el.children.flatMap((c) => all(c))];
const nav = (arg = '') => ({ arg, query: {}, go: () => {}, post: async () => {} });

function laneText(t) {
  const view = page();
  mapView.render(view, catchupModel(t), nav());
  const lane = all(view).find((e) => e.tagName === 'SECTION' && e.getAttribute('data-n') === '300');
  assert.ok(lane, 'a lane for #300');
  return all(lane).find((e) => e.className === 'lane-hive')?.textContent ?? '';
}

function featureHiveText(t) {
  const view = page();
  featureView.render(view, catchupModel(t), nav('300'));
  return all(view).find((e) => e.getAttribute('aria-label') === 'Hive')?.textContent ?? '';
}

void test('the lane of a catch-up run on the Map shows the runner cell', (t) => {
  const text = laneText(t);
  assert.match(text, /#318/u);
  assert.match(text, /npm run test:unit/u);
});

void test('the lane of a catch-up run on the Map shows the wait cell', (t) => {
  assert.match(laneText(t), /⧗/u);
});

void test('the stepper of the catch-up run does not read the raw run key', (t) => {
  assert.doesNotMatch(laneText(t), /p300-catchup slots/iu);
});

void test('the Feature hive shows the runner cell and the wait cell', (t) => {
  const text = featureHiveText(t);
  assert.match(text, /#318/u);
  assert.match(text, /npm run test:unit/u);
  assert.match(text, /⧗/u);
});
