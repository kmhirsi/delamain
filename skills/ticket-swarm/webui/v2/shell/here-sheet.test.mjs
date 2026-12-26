import '../../../fixtures/view-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusTexts } from './status.mjs';

const sheet = () => import('./here-sheet.mjs');
const mark = () => import('./remote-mark.mjs');

const IDS = ['repo', 'branch', 'runs', 'agents', 'spend', 'last', 'log', 'remote'];

const model = ({ status = {}, webui = {}, hive = {} } = {}) => ({
  status: {
    live: 2,
    agents: 3,
    free: 1,
    usage: null,
    spendToday: 4.2,
    spendPerHour: 1.86,
    lastEvent: { t: '2026-11-29T14:32:00', ticket: 203, text: 'MERGED into parent/200' },
    lead: 'blue',
    ...status,
  },
  provider: { displayName: 'Claude Code', mode: 'auto', capabilities: { proactiveUsage: false } },
  runs: [],
  run: null,
  features: [],
  inbox: [],
  hive: { agents: [], free: [], ...hive },
  webui: {
    repo: 'example/widgets',
    root: '/home/sam/repos/widgets',
    head: { current: 'trunk', sha: '86b3039aa', default: 'trunk', branches: [{ name: 'trunk', sha: '86b3039aa' }] },
    remote: { on: true, state: 'on', devices: [] },
    read: {},
    ...webui,
  },
});

const rowsOf = async (over) => {
  const { sheetRows } = await sheet();
  return Object.fromEntries(sheetRows(model(over)).map((row) => [row.id, row]));
};

void test('the sheet has a row for each fact, the log and Remote control, in order', async () => {
  const { sheetRows } = await sheet();
  const rows = sheetRows(model());
  assert.deepEqual(
    rows.map((row) => row.id),
    IDS,
  );
  for (const row of rows) {
    assert.equal(typeof row.label, 'string', row.id);
    assert.ok(row.label.length > 0, row.id);
    assert.equal(typeof row.value, 'string', row.id);
  }
});

void test('the repo, branch, runs, log and Remote control rows open something, the other facts do not', async () => {
  const rows = await rowsOf();
  for (const id of ['repo', 'branch', 'runs', 'log', 'remote']) {
    assert.ok(rows[id].act, `${id} has an act`);
  }
  for (const id of ['agents', 'spend', 'last']) {
    assert.ok(!rows[id].act, `${id} has no act`);
  }
});

void test('the rows name the repo and the branch of the title bar', async () => {
  const rows = await rowsOf();
  assert.match(rows.repo.value, /widgets/u);
  assert.match(rows.branch.value, /trunk/u);
});

void test('with no repo name the repo row names the folder', async () => {
  const rows = await rowsOf({ webui: { repo: null, root: '/home/sam/repos/shop-api' } });
  assert.match(rows.repo.value, /shop-api/u);
});

void test('the rows hold the facts of the status bar', async () => {
  const rows = await rowsOf();
  assert.match(rows.runs.value, /\b2\b/u);
  assert.match(rows.agents.value, /\b3\b/u);
  assert.match(rows.agents.value, /1 free slot/u);
  assert.match(rows.spend.value, /\$4\.20/u);
  assert.match(rows.spend.value, /\$1\.86\/h/u);
  assert.equal(rows.last.value, statusTexts(model()).last);
});

void test('the agents row keeps what the runner and the queue do', async () => {
  const hive = { runners: [{ ticket: 201, label: 'gates', gate: { mode: 'count', pct: 62 } }], waits: [] };
  const rows = await rowsOf({ hive });
  const all = Object.values(rows)
    .map((row) => row.value)
    .join('\n');
  assert.match(all, /#201 tests 62%/u);
});

void test('with nothing running the figures are zero and there is no event', async () => {
  const rows = await rowsOf({
    status: { live: 0, agents: 0, free: 4, spendToday: 0, spendPerHour: 0, lastEvent: null },
  });
  assert.match(rows.runs.value, /\b0\b/u);
  assert.match(rows.agents.value, /4 free slots/u);
  assert.match(rows.spend.value, /\$0\.00/u);
  assert.equal(rows.last.value, 'No event');
});

void test('the Remote control row says on or off', async () => {
  const on = await rowsOf();
  const off = await rowsOf({ webui: { remote: { on: false, state: 'off', devices: [] } } });
  assert.match(on.remote.label, /Remote control/u);
  assert.match(on.remote.value, /\bon\b/iu);
  assert.match(off.remote.value, /\boff\b/iu);
});

const all = (el) => [el, ...el.children.flatMap(all)];
const attr = (el, name) => all(el).map((node) => node.getAttribute(name));
const nameOf = (el) => attr(el, 'aria-label').find(Boolean) ?? el.textContent;

const shape = (el) => {
  const skip = new Set(['aria-label', 'title']);
  const attrs = [...el.attrs].filter(([name]) => !skip.has(name)).toSorted();
  return [el.tagName, el.className, attrs, Object.entries(el.dataset).toSorted(), el.children.map(shape)];
};

const drawn = async (remote) => {
  const { remoteMark } = await mark();
  const el = document.createElement('a');
  el.setAttribute('href', '#remote');
  remoteMark(el, remote);
  return el;
};

const ON = { on: true, state: 'on', devices: [] };
const OFF = { on: false, state: 'off', devices: [] };

void test('the mark links to Remote control and says on or off by name', async () => {
  const on = await drawn(ON);
  const off = await drawn(OFF);
  assert.ok(attr(on, 'href').includes('#remote'));
  assert.match(nameOf(on), /Remote control\W+on\b/iu);
  assert.match(nameOf(off), /Remote control\W+off\b/iu);
});

void test('the mark says stopped with the reason, and a setup that waits is not on', async () => {
  const words = 'Tailscale Funnel was on';
  const stopped = await Promise.all([
    drawn({ on: true, state: 'error', devices: [], error: { words } }),
    drawn({ on: false, state: 'off', devices: [], error: { words } }),
  ]);
  for (const el of stopped) assert.match(nameOf(el), /Remote control\W+stopped\W+Tailscale Funnel was on/iu);
  const waits = await drawn({ on: true, state: 'setup', devices: [], error: null });
  assert.match(nameOf(waits), /Remote control\W+off\b/iu);
  const rows = await rowsOf({ webui: { remote: { on: false, state: 'off', devices: [], error: { words } } } });
  assert.match(rows.remote.value, /stopped/iu);
});

void test('on and off differ by more than the name', async () => {
  assert.notDeepEqual(shape(await drawn(ON)), shape(await drawn(OFF)));
});

void test('the mark follows a change from off to on and back', async () => {
  const { remoteMark } = await mark();
  const el = await drawn(OFF);
  const before = shape(el);
  remoteMark(el, ON);
  assert.match(nameOf(el), /Remote control\W+on\b/iu);
  remoteMark(el, OFF);
  assert.match(nameOf(el), /Remote control\W+off\b/iu);
  assert.deepEqual(shape(el), before);
});

void test('with no remote state the mark never says on', async () => {
  const el = await drawn(undefined);
  assert.doesNotMatch(nameOf(el), /Remote control\W+on\b/iu);
});
