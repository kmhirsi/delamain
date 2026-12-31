import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWS } from '../../shell/router.mjs';
import { AXES, briefOf, briefWords, contextLines, isFresh, tilesOf } from './home-status.mjs';

const model = (over = {}) => ({
  inbox: [],
  features: [],
  runs: [],
  shipped: [],
  status: { agents: 0, free: 0, spendToday: 0 },
  health: null,
  webui: { read: { sources: { health: true } } },
  ...over,
});

const tile = (m, view, extra) => tilesOf(m, extra).find((t) => t.view === view);
const line = (m, view, extra) => {
  const { line: words, tone } = tile(m, view, extra);
  return [words, tone];
};

test('the status row has one tile per view of the app but Home, the page of one feature, the Guide, Remote control, the setup and the projects', () => {
  const shown = AXES.map((a) => a.view);

  assert.deepEqual(
    shown.toSorted(),
    VIEWS.filter((v) => !['home', 'feature', 'guide', 'remote', 'start', 'projects'].includes(v)).toSorted(),
  );
  assert.deepEqual(
    tilesOf(model()).map((t) => t.hash),
    shown.map((v) => `#${v}`),
  );
});

test('a repo with nothing in it reads calm: every tile is grey', () => {
  const tiles = tilesOf(model(), { drafts: 0 });

  assert.deepEqual(
    tiles.map((t) => [t.name, t.line, t.tone]),
    [
      ['Inbox', 'Nothing waits', 'grey'],
      ['Architecture', 'The map of the code', 'grey'],
      ['UX', 'Screens and flows', 'grey'],
      ['UI', 'Rules of the interface', 'grey'],
      ['Planning', 'No draft', 'grey'],
      ['Execution', 'Nothing runs', 'grey'],
      ['Agents', 'Idle', 'grey'],
      ['Git', 'Changes, branches, worktrees', 'grey'],
      ['Health', 'Not checked', 'grey'],
      ['Machines', 'Tests run on this PC', 'grey'],
      ['Insights', '$0.00 today', 'grey'],
    ],
  );
});

test('the Inbox tile counts what waits for the owner', () => {
  assert.deepEqual(line(model({ inbox: [{}] }), 'inbox'), ['1 needs you', 'amber']);
  assert.deepEqual(line(model({ inbox: [{}, {}, {}] }), 'inbox'), ['3 need you', 'amber']);
});

test('the Planning tile counts the drafts and the planned features', () => {
  const planned = model({ features: [{ lane: 'planned' }, { lane: 'planned' }, { lane: 'live' }] });

  assert.deepEqual(line(planned, 'plan', { drafts: 1 }), ['1 draft · 2 planned', 'purple']);
  assert.deepEqual(line(planned, 'plan', { drafts: null }), ['2 planned', 'purple']);
  assert.deepEqual(line(model(), 'plan', { drafts: 3 }), ['3 drafts', 'purple']);
});

test('the Execution tile says what runs, what waits for review, and a runner that crashed', () => {
  const busy = model({ features: [{ lane: 'live' }, { lane: 'pr' }, { lane: 'pr' }] });

  assert.deepEqual(line(busy, 'map'), ['1 live · 2 in review', 'blue']);
  assert.deepEqual(line(model({ features: [{ lane: 'pr' }] }), 'map'), ['1 in review', 'green']);
  assert.deepEqual(line(model({ runs: [{ died: true, old: false }] }), 'map'), ['1 runner crashed', 'red']);
  assert.deepEqual(line(model({ runs: [{ died: true, old: true }] }), 'map'), ['Nothing runs', 'grey']);
});

test('the Agents, Health, Architecture and Insights tiles read the status, the checks and the spend', () => {
  const checks = [{ id: 'map-doc', status: 'pass' }];
  const m = model({
    status: { agents: 3, free: 1, spendToday: 4.5 },
    health: { done: 20, total: 21, left: 1, blocking: 0, checks },
  });

  assert.deepEqual(line(m, 'agents'), ['3 at work', 'blue']);
  assert.deepEqual(line(model({ status: { agents: 0, free: 2 } }), 'agents'), ['Idle · 2 free slots', 'grey']);
  assert.deepEqual(line(m, 'health'), ['20/21 set up · 1 thing left to set up', 'amber']);
  assert.deepEqual(line(model({ health: { done: 10, total: 14, left: 4, blocking: 2, checks: [] } }), 'health'), [
    '10/14 set up · 4 things left to set up · 2 checks block Start',
    'red',
  ]);
  assert.deepEqual(line(model({ health: { done: 9, total: 9, left: 0, blocking: 0, checks: [] } }), 'health'), [
    '9/9 set up · Ready for agents',
    'green',
  ]);
  assert.deepEqual(line(m, 'codebase'), ['Mapped', 'green']);
  const stale = model({
    health: { done: 8, total: 9, left: 1, blocking: 0, checks: [{ id: 'map-doc', status: 'warn' }] },
  });
  assert.deepEqual(line(stale, 'codebase'), ['No current map', 'amber']);
  assert.deepEqual(line(m, 'insights'), ['$4.50 today', 'grey']);
});

test('while the health checks are not read, their two tiles say so', () => {
  const pending = model({ webui: { read: { sources: { health: false } } } });

  assert.deepEqual(line(pending, 'health'), ['Checking…', 'grey']);
  assert.deepEqual(line(pending, 'codebase'), ['Reading…', 'grey']);
});

test('the one message names the worst thing first, with its view', () => {
  const died = model({ runs: [{ died: true, old: false }], inbox: [{}] });
  const waits = model({ inbox: [{}, {}], features: [{ lane: 'live' }] });
  const unready = model({
    health: { done: 4, total: 9, left: 5, blocking: 1, checks: [] },
    features: [{ lane: 'live' }],
  });
  const building = model({ features: [{ lane: 'live' }, { lane: 'pr' }] });

  assert.equal(briefOf(died).view, 'map');
  assert.match(briefOf(died).text, /^1 runner crashed\./u);
  assert.deepEqual(briefOf(waits), {
    text: '2 things wait for you. The agents go on once you answer in the Inbox.',
    view: 'inbox',
  });
  assert.match(briefOf(model({ inbox: [{}] })).text, /^One thing waits for you\./u);
  assert.equal(briefOf(unready).view, 'health');
  assert.deepEqual(briefOf(building), {
    text: '1 feature is being built, and 1 feature gets ready for your review. Nothing needs you right now.',
    view: 'map',
  });
  assert.equal(briefOf(model({ features: [{ lane: 'planned' }] })).view, null);
  assert.equal(briefOf(model(), { drafts: 2 }), null);
  assert.deepEqual(briefOf(model(), { drafts: 0 }), {
    text: 'Nothing is in progress. Tell me what you want to build, or ask me where to start.',
    view: null,
  });
});

test('a repo is fresh until it has a feature, a run, a shipped parent or a draft', () => {
  assert.equal(isFresh(model()), true);
  assert.equal(isFresh(model(), { drafts: 0 }), true);
  assert.equal(isFresh(model(), { drafts: 1 }), false);
  assert.equal(isFresh(model({ features: [{ lane: 'planned' }] })), false);
  assert.equal(isFresh(model({ runs: [{}] })), false);
  assert.equal(isFresh(model({ shipped: [{}] })), false);
});

test('the chat gets one line per tile', () => {
  const lines = contextLines(model({ inbox: [{}] }), { drafts: 0 });

  assert.equal(lines.length, AXES.length);
  assert.equal(lines[0], 'Inbox: 1 needs you');
  assert.equal(lines.at(-1), 'Insights: $0.00 today');
});

const chat = (id, title) => ({ kind: 'chat', chat: id, title, reason: 'Keep the copies?' });

test('a chat that asks comes first on the home page, by name, unless it is on screen already', () => {
  const m = model({ inbox: [chat('t1', 'Set up the repo'), chat('t2', 'Fix the map'), {}] });
  assert.deepEqual(briefOf(m), {
    text: '2 chats wait for your answer',
    detail: 'Set up the repo: Keep the copies?',
    chat: 't1',
    view: 'inbox',
  });
  assert.equal(briefOf(m, { shown: (id) => id === 't1' }).chat, 't2');
  assert.equal(briefOf(m, { shown: () => true }).chat, undefined);
});

const said = (...features) => briefOf(model({ features }));

test('the one message names the pull request that waits, and links to its feature', () => {
  const slots = { lane: 'pr', n: 398, title: 'Name the save slots', pr: { n: 412, state: 'OPEN' } };
  assert.deepEqual(said(slots), {
    pull: '#412 Name the save slots',
    hash: '#feature/398',
    text: ' waits for your review. Nothing else needs you.',
    view: 'map',
  });
  assert.equal(briefWords(said(slots)), '#412 Name the save slots waits for your review. Nothing else needs you.');
  assert.equal(
    said(slots, { lane: 'live' }).text,
    ' waits for your review, and 1 feature is being built. Nothing else needs you.',
  );
  assert.equal(
    said(slots, slots, { lane: 'live' }).text,
    '2 pull requests wait for your review, and 1 feature is being built. Nothing else needs you.',
  );
  assert.equal(
    said({ ...slots, landing: { state: 'run' } }).text,
    '1 feature gets ready for your review. Nothing needs you right now.',
  );
  assert.equal(said({ lane: 'live' }).text, '1 feature is being built. Nothing needs you right now.');
});
