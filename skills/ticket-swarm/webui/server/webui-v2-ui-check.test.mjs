// The UI check tab of the inspector (SPEC 5.3, 5.13): its head, panes, views, theme switch and check list.
// What `GET /ticket/ui-check` gives is in webui-ticket.test.mjs; the tab list of the inspector is in
// webui-v2-inspector.test.mjs.
import { buttonOf, find } from '../v2/views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { uiCheckTab } = await import('../v2/views/inspector/ui-check-tab.mjs');

const checks = [
  { id: 'a', kind: 'present', text: 'The title is shown', state: 'pass', judge: 'DOM' },
  {
    id: 'b',
    kind: 'layout',
    text: 'The list is under the title',
    state: 'fail',
    judge: 'DOM boxes',
    found: 'The list overlaps the title',
  },
  {
    id: 'c',
    kind: 'look',
    text: 'The tones match',
    state: 'waived',
    reason: 'Tones differ on purpose',
    judge: 'vision',
  },
];

/** A screen as `uiCheckOf` gives it: the URL of each shot is a string. */
const screen = (id, themes, list = checks) => ({
  id,
  mockup: { path: `mockups/${id}.html`, version: '3', png: `/mockup.png?id=${id}` },
  width: 1440,
  theme: themes[0],
  shots: Object.fromEntries(themes.map((t) => [t, `/shot.png?id=${id}&theme=${t}`])),
  checks: list,
});
const data = (screens, verdict = 'FAIL') => ({
  round: 2,
  verdict,
  reviewer: { name: 'swarm-ui-reviewer', model: 'opus', costUsd: 0.42 },
  screens,
});

const text = (el) => el.textContent;
const row = (el, what) => find(el, (c) => c.tagName === 'LI' && c.textContent.includes(what));
const images = (el) => el.all().filter((c) => c.tagName === 'IMG');
const sources = (el) => images(el).map((c) => c.getAttribute('src'));
const slider = (el) => find(el, (c) => c.tagName === 'INPUT' && c.getAttribute('type') === 'range');
const pressed = (el, label) => buttonOf(el, label)?.getAttribute('aria-pressed');

void test('the head has the stage chip, the reviewer, its model and its cost', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  const t = text(el);
  assert.ok(t.includes('UI review · round 2 · FAIL'), t);
  assert.match(t, /swarm-ui-reviewer/u);
  assert.match(t, /opus/u);
  assert.ok(t.includes('$0.42'), t);
  assert.ok(text(uiCheckTab(data([screen('home', ['dark'])], 'PASS'), {})).includes('UI review · round 2 · PASS'));
});

void test('the count says how many checks pass, of all', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  assert.match(text(el), /1 of 3 checks pass/u);
});

void test('the list shows the state, kind, text and judge of each check', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  const passed = text(row(el, 'The title is shown'));
  for (const word of ['pass', 'present', 'DOM']) {
    assert.ok(passed.includes(word), `pass row: ${word}`);
  }
  const failed = text(row(el, 'The list is under the title'));
  for (const word of ['fail', 'layout', 'DOM boxes']) {
    assert.ok(failed.includes(word), `fail row: ${word}`);
  }
  const waived = text(row(el, 'The tones match'));
  for (const word of ['waived', 'look', 'vision']) {
    assert.ok(waived.includes(word), `waived row: ${word}`);
  }
});

void test('a failed check shows what was found and a waived one the reason', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  const failed = text(row(el, 'The list is under the title'));
  assert.match(failed, /The list overlaps the title/u);
  assert.doesNotMatch(failed, /Tones differ/u);
  const waived = text(row(el, 'The tones match'));
  assert.match(waived, /Tones differ on purpose/u);
  assert.doesNotMatch(waived, /overlaps/u);
  const passed = text(row(el, 'The title is shown'));
  assert.doesNotMatch(passed, /overlaps|Tones differ/u);
});

void test('the Mockup pane has the path and version, the Built pane the width, theme and round', () => {
  const el = uiCheckTab(data([screen('home', ['dark', 'light'])]), {});
  const t = text(el);
  const built = find(el, (c) => c.getAttribute?.('data-pane') === 'built');
  assert.ok(built, 'no Built pane');
  assert.ok(text(built).includes('round 2'), text(built));
  assert.ok(t.includes('Mockup'), t);
  assert.ok(t.includes('mockups/home.html'), t);
  assert.match(t, /v3|version 3/iu);
  assert.ok(t.includes('Built'), t);
  assert.match(t, /1440\s*px/u);
  assert.match(t, /dark/u);
});

void test('the view picker has three views; Side by side shows both panes, with no slider', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  for (const name of ['Side by side', 'Overlay', 'Changed pixels']) {
    assert.ok(buttonOf(el, name), name);
  }
  assert.equal(pressed(el, 'Side by side'), 'true', 'Side by side is the first view');
  assert.deepEqual(sources(el).toSorted(), ['/mockup.png?id=home', '/shot.png?id=home&theme=dark']);
  assert.ok(!slider(el), 'a slider shows');
});

void test('Overlay lays the built screen over the mockup and has a slider', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  buttonOf(el, 'Overlay').fire('click');
  assert.equal(pressed(el, 'Overlay'), 'true');
  assert.equal(pressed(el, 'Side by side'), 'false');
  assert.ok(slider(el), 'no slider');
  assert.deepEqual(sources(el).toSorted(), ['/mockup.png?id=home', '/shot.png?id=home&theme=dark']);
  assert.match(text(el), /1 of 3 checks pass/u, 'the list stays');
});

void test('Changed pixels is a view of its own, with no slider', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  buttonOf(el, 'Overlay').fire('click');
  buttonOf(el, 'Changed pixels').fire('click');
  assert.equal(pressed(el, 'Changed pixels'), 'true');
  assert.equal(pressed(el, 'Overlay'), 'false');
  assert.ok(!slider(el), 'a slider shows');
  assert.ok(images(el).length > 0, 'no image');
  buttonOf(el, 'Side by side').fire('click');
  assert.equal(pressed(el, 'Side by side'), 'true');
  assert.ok(!slider(el), 'a slider shows');
});

void test('the theme switch shows only when both themes were shot', () => {
  const one = uiCheckTab(data([screen('home', ['dark'])]), {});
  assert.ok(!buttonOf(one, 'Light') && !buttonOf(one, 'light'));
  assert.ok(!buttonOf(one, 'Dark') && !buttonOf(one, 'dark'));
  const both = uiCheckTab(data([screen('home', ['dark', 'light'])]), {});
  assert.ok(buttonOf(both, 'Light') || buttonOf(both, 'light'));
  assert.ok(buttonOf(both, 'Dark') || buttonOf(both, 'dark'));
});

void test('the theme switch swaps the built shot in every view', () => {
  const el = uiCheckTab(data([screen('home', ['dark', 'light'])]), {});
  assert.ok(sources(el).includes('/shot.png?id=home&theme=dark'));
  (buttonOf(el, 'Light') ?? buttonOf(el, 'light')).fire('click');
  assert.ok(sources(el).includes('/shot.png?id=home&theme=light'), 'the light shot is shown');
  assert.ok(!sources(el).includes('/shot.png?id=home&theme=dark'), 'the dark shot is gone');
  buttonOf(el, 'Overlay').fire('click');
  assert.ok(sources(el).includes('/shot.png?id=home&theme=light'), 'the light shot stays in Overlay');
  (buttonOf(el, 'Dark') ?? buttonOf(el, 'dark')).fire('click');
  assert.ok(sources(el).includes('/shot.png?id=home&theme=dark'));
});

void test('a ticket with one screen has no screen picker', () => {
  const el = uiCheckTab(data([screen('home', ['dark'])]), {});
  assert.ok(!buttonOf(el, 'home'));
});

void test('a ticket with several screens has a screen picker that shows the screen picked', () => {
  const detail = screen('detail', ['dark'], [{ id: 'd', kind: 'present', text: 'The detail is shown', state: 'pass' }]);
  const picked = [];
  const el = uiCheckTab(data([screen('home', ['dark']), detail]), { onPick: (id) => picked.push(id) });
  assert.ok(buttonOf(el, 'home') && buttonOf(el, 'detail'));
  assert.match(text(el), /1 of 3 checks pass/u);
  assert.ok(sources(el).includes('/mockup.png?id=home'));
  buttonOf(el, 'detail').fire('click');
  assert.match(text(el), /1 of 1 checks pass/u);
  assert.match(text(el), /The detail is shown/u);
  assert.doesNotMatch(text(el), /The list is under the title/u);
  assert.ok(sources(el).includes('/mockup.png?id=detail'));
  assert.ok(!sources(el).includes('/mockup.png?id=home'));
  assert.deepEqual(picked, ['detail']);
});

void test('no data says there is no UI check yet', () => {
  assert.match(text(uiCheckTab(null, {})), /No UI check yet\./u);
});
