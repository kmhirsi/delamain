import assert from 'node:assert/strict';
import { test } from 'node:test';
import { find } from '../agents/agent-test-dom.mjs';

const { holdStage, labelOf, mapNote, oldChip, oldNote, viewsMenu, viewWord } = await import('./plan-fresh.mjs');
const { gateBar, gateFor, planSays } = await import('./plan-gate.mjs');

const SINCE = '2026-12-24T10:00:00.000Z';
const OK = { state: 'ok' };
const UX = {
  state: 'behind',
  own: true,
  whole: true,
  behind: 24,
  total: 24,
  since: SINCE,
  commits: 265,
  seconds: 900,
  top: [
    { name: 'Architecture', commits: 46 },
    { name: 'Plan', commits: 16 },
  ],
};
const MAP = { state: 'behind', missing: 49, gone: 0, files: ['private/guard-kinds.mjs'] };

const viewsOf = (state, parts, extra = {}) => ({
  state,
  share: 0,
  hold: state !== 'ok',
  old: false,
  needs: ['ux', 'ui', 'map'],
  parts: { ux: OK, ui: OK, map: OK, ...parts },
  waits: [],
  ...extra,
});

const planOf = (views) => ({
  id: 's',
  state: 'done',
  decisions: [{ id: 'a', question: 'a?', answer: 'yes', status: 'settled' }],
  draft: { tickets: [] },
  scopeState: 'approved',
  views,
});

const words = (el) => el.textContent.replaceAll(/\s+/gu, ' ').trim();
const item = (el, name) => find(el, (one) => one.dataset?.item === name);

const press = (el) => el.fire('click');
const said = (state) => {
  const { word, state: kind } = planSays(planOf({ state, hold: true }));
  return [kind, word];
};

test('the label of the contract says the state of the three views in one line', () => {
  const none = { state: 'none', cause: 'not-made' };
  const cases = [
    [viewsOf('ok', {}), 'green', 'views up to date'],
    [viewsOf('behind', { ux: UX, map: MAP }), 'amber', '2 of 3 views are behind'],
    [viewsOf('behind', { ux: UX }), 'amber', 'the UX screens are behind'],
    [viewsOf('behind', { ux: UX, ui: none, map: MAP }), 'amber', 'both views are behind'],
    [viewsOf('running', { ux: { ...UX, state: 'running' } }), '', 'updating the views, 2 of 3 ready'],
    [viewsOf('failed', { ux: { ...UX, state: 'failed' } }), 'red', 'the UX screens failed'],
    [viewsOf('failed', { map: { ...MAP, state: 'stopped' } }), 'red', 'the Architecture map stopped'],
    [viewsOf('behind', { ux: UX }, { old: true, hold: false }), 'amber', 'drawn on old views'],
    [viewsOf('ok', { ux: none, ui: none, map: none }), 'grey', 'no views made yet'],
    [viewsOf('checking', {}, { parts: null }), '', 'checking the views'],
  ];
  for (const [views, tone, line] of cases) {
    assert.deepEqual(labelOf(views).slice(1), [tone, line]);
  }
});

test('the held plan says what is behind, how long the update takes and why it is a whole capture', () => {
  const el = holdStage(planOf(viewsOf('behind', { ux: UX, map: MAP })));
  assert.match(words(el), /Nothing is drawn yet: 2 of 3 views are behind the code/u);
  assert.match(words(el), /265 commits landed since 24 December/u);
  assert.match(words(item(el, 'view:ux')), /All 24 stories show an older app ?about 15 min/u);
  assert.match(words(item(el, 'view:ux')), /all of them are captured again/u);
  assert.match(words(item(el, 'view:map')), /49 files are on no part of the map/u);
  const few = holdStage(planOf(viewsOf('behind', { ux: { ...UX, whole: false, behind: 2, seconds: 112 } })));
  assert.match(words(item(few, 'view:ux')), /2 of 24 stories show an older app ?about 2 min.*Only these/u);
});

test('the words of the owner are shown while they wait', () => {
  const views = viewsOf('behind', { ux: UX }, { waits: [{ path: '/plan/impact', ask: 'Fewer files' }] });
  assert.match(words(holdStage(planOf(views), { empty: false })), /The plan waits.*“Fewer files”/u);
});

test('a failure says its cause, what is kept, and has the log', () => {
  const ux = { ...UX, state: 'failed', why: 'Chrome could not start on this PC.', log: 'browserType.launch' };
  const el = holdStage(planOf(viewsOf('failed', { ux })));
  assert.match(words(el), /The UX screens could not be brought up to date/u);
  assert.match(words(el), /Chrome could not start on this PC\..*The screens of 24 December.*browserType\.launch/u);
});

test('one press brings the views up to date, and the old views take two', () => {
  const sent = [];
  const fx = { viewsAct: (act) => sent.push(act) };
  const session = planOf(viewsOf('behind', { ux: UX, map: MAP }));
  const bar = gateBar(gateFor(session, fx));
  assert.equal(words(item(bar, 'update-views')), 'Bring both up to date');
  press(item(bar, 'update-views'));
  press(item(bar, 'old-views'));
  assert.deepEqual(sent, ['update', 'old']);
  assert.equal(words(item(bar, 'old-views')), 'Draw on the old views');
  const sure = gateBar(gateFor(session, { ...fx, oldSure: true }));
  assert.equal(words(item(sure, 'old-views')), 'Press again: every drawing gets the mark Old views');
});

test('the step at the foot follows the update, and never leaves the plan with no way on', () => {
  const running = viewsOf('running', { ux: { ...UX, state: 'running' } }, { share: 0.45 });
  const gate = gateFor(planOf(running));
  assert.deepEqual([gate.kind, gate.words, gate.share], ['work', 'Updating, 45%', 0.45]);
  assert.equal(gate.side.words, 'Draw on the old views');
  const failed = gateFor(planOf(viewsOf('failed', { ux: { ...UX, state: 'failed' } })));
  assert.deepEqual([failed.kind, failed.words, failed.tone], ['go', 'Try the UX screens again', 'red']);
  assert.equal(failed.lead, '2 of 3 views are up to date.');
  const pressed = gateFor(planOf(viewsOf('behind', { ux: UX })), { viewing: 'update' });
  assert.equal(pressed.kind, 'work', 'the press answers at once');
});

test('the orb and the list of plans say that a plan is held, from the few facts of the feed', () => {
  assert.deepEqual(said('behind'), ['need', 'The views are behind the code']);
  assert.deepEqual(said('running'), ['work', 'Updating the views']);
  assert.deepEqual(said('failed'), ['fail', 'The views could not be updated']);
});

test('each station of the contract says how its view stands while one is not up to date', () => {
  const session = { views: viewsOf('behind', { ux: UX, map: MAP }) };
  assert.deepEqual(viewWord(session, 'story'), ['behind', 'amber', '265 commits']);
  assert.deepEqual(viewWord(session, 'ui'), ['up to date', 'green']);
  assert.deepEqual(viewWord(session, 'code'), ['behind', 'amber', '49 files']);
  assert.equal(viewWord({ views: viewsOf('ok', {}) }, 'story'), null);
  assert.equal(viewWord(session, 'spec'), null);
});

test('a drawing made on old views carries its mark, and the banner offers the update', () => {
  const old = { since: SINCE, commits: 265, files: 0 };
  const mockup = { screen: 'home', versions: [{ version: 1, oldViews: old }, { version: 2 }] };
  assert.equal(words(oldChip(mockup, 1)), 'Old views');
  assert.match(oldChip(mockup, 1).title ?? oldChip(mockup, 1).getAttribute('title'), /24 December, 265 commits/u);
  assert.equal(oldChip(mockup, 2), null);
  const sent = [];
  const behind = { mockups: [mockup], views: viewsOf('behind', { ux: UX }, { old: true, hold: false, drawnOld: 1 }) };
  const note = oldNote(behind, { viewsAct: (act) => sent.push(act) });
  press(item(note, 'update-views'));
  assert.deepEqual(sent, ['update']);
  const fresh = { ...behind, views: viewsOf('ok', {}, { drawnOld: 1 }) };
  assert.match(words(oldNote(fresh, {})), /up to date now.*loses its mark when it is drawn again/u);
  assert.equal(oldNote({ ...fresh, views: viewsOf('ok', {}, { drawnOld: 0 }) }, {}), null);
});

test('a view that was never made says so, and holds nothing', () => {
  const none = { state: 'none', cause: 'not-made' };
  const views = viewsOf('ok', { ux: { state: 'none', cause: 'no-app' }, map: none });
  const menu = words(viewsMenu({ views }));
  assert.match(menu, /No app to photograph/u);
  assert.match(menu, /Not made yet/u);
  assert.notEqual(gateFor(planOf(views)).item, 'update-views');
});

test('the Architecture station offers the map that was brought up to date, to be saved', () => {
  const saves = [];
  const map = { state: 'ok', draft: true, did: { placed: 49 } };
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ diff: '+ a' }) });
  const note = mapNote({ id: 's', views: viewsOf('ok', { map }) }, { saveMap: () => saves.push(1) });
  globalThis.fetch = real;
  assert.match(words(note), /49 files placed on the architecture map/u);
  press(item(note, 'save-map'));
  assert.deepEqual(saves, [1]);
  assert.equal(mapNote({ id: 's', views: viewsOf('ok', {}) }, {}), null);
});
