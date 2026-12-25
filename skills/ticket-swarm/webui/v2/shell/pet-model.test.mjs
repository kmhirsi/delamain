import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxBeside,
  cacheLine,
  clampBox,
  clampOrb,
  clock,
  contextLine,
  costText,
  limitRows,
  minutesText,
  orbAct,
  orbStatus,
  planLine,
  resetText,
  sidesFor,
  startersOf,
  threadKey,
  carriedTo,
  tokens,
  usageShare,
  viewName,
  whenText,
} from './pet-model.mjs';

const at = (d, hh, mm) => new Date(2026, 11, d, hh, mm).getTime();

test('views carry the names the owner sees', () => {
  assert.equal(viewName('codebase'), 'Architecture');
  assert.equal(viewName('design'), 'UX');
  assert.equal(viewName('ui'), 'UI');
  assert.equal(threadKey('inspector'), 'feature');
});

test('tokens and clock read short', () => {
  assert.equal(tokens(812), '812');
  assert.equal(tokens(46_200), '46k');
  assert.equal(tokens(1_000_000), '1M');
  assert.equal(clock(at(19, 9, 5)), '09:05');
});

test('a reset today shows the time, a later one the day too', () => {
  const now = at(19, 10, 0);
  assert.equal(resetText(at(19, 14, 30), now), 'resets 14:30');
  assert.equal(resetText(new Date(at(24, 1, 0)).toISOString(), now), 'resets Thu 01:00');
  assert.equal(resetText(at(19, 9, 0), now), '');
  assert.equal(resetText(null, now), '');
});

test('minutes left read to the minute', () => {
  assert.equal(minutesText(30e3), 'under a minute');
  assert.equal(minutesText(4 * 60e3 + 59e3), '4 min');
  assert.equal(minutesText(65 * 60e3), '1 h 5 min');
  assert.equal(minutesText(120 * 60e3), '2 h');
});

test('the cache line counts down and says when it went cold', () => {
  const meta = { cache: { at: at(19, 14, 0), ttl: 5 * 60e3 } };
  const warm = cacheLine(meta, at(19, 14, 1));
  assert.equal(warm.warm, true);
  assert.equal(warm.text, 'Cache 4 min left');
  assert.match(warm.title, /until 14:05/u);
  const cold = cacheLine(meta, at(19, 14, 9));
  assert.deepEqual([cold.warm, cold.text], [false, 'Cache cold since 14:05']);
  assert.equal(cacheLine({ cache: { at: null } }), null);
});

test('the context line gives the share and the tokens', () => {
  const line = contextLine({ context: { used: 46_000, window: 200_000 } });
  assert.equal(line.text, '23% context');
  assert.match(line.title, /46k of 200k tokens/u);
});

test('limits come from the thread first, then from the plan usage', () => {
  const now = at(19, 10, 0);
  const plan = [
    {
      provider: 'claude',
      windows: [
        { name: 'five_hour', used: 0.2, resetsAt: new Date(at(19, 12, 0)).toISOString() },
        { name: 'seven_day', used: 0.55, resetsAt: new Date(at(23, 8, 0)).toISOString() },
      ],
    },
  ];
  const rows = limitRows({ five_hour: { used: 0.41, resetsAt: at(19, 13, 0) } }, plan, { now });
  assert.deepEqual(rows, [
    { id: 'five_hour', name: '5 hours', used: 0.41, reset: 'resets 13:00' },
    { id: 'seven_day', name: 'Week', used: 0.55, reset: 'resets Wed 08:00' },
  ]);
  const agy = [...plan, { provider: 'antigravity', windows: [{ name: 'weekly', used: 0.12, resetsAt: null }] }];
  assert.deepEqual(
    limitRows({}, agy, { provider: 'antigravity', now }).map((row) => [row.name, row.used]),
    [['Week', 0.12]],
  );
  assert.deepEqual(limitRows({}, plan, { provider: 'antigravity', now }), []);
  const line = planLine(rows);
  assert.equal(line.text, 'Plan 55%');
  assert.match(line.title, /5 hours: 41% used, resets 13:00/u);
  assert.equal(planLine([]), null);
});

test('the gauge of the orb shows the fuller of context and plan, and nothing when nearly empty', () => {
  const context = contextLine({ context: { used: 46_000, window: 200_000 } });
  assert.equal(usageShare(context, { share: 0.55 }), 0.55);
  assert.equal(usageShare(context, { share: 0.1 }), 0.23);
  assert.equal(usageShare(context, null), 0.23);
  assert.equal(usageShare({ share: 0.01 }, null), null);
  assert.equal(usageShare(null, null), null);
});

test('cost reads in dollars, and nothing when free', () => {
  assert.equal(costText(0), '');
  assert.equal(costText(0.004), 'under $0.01');
  assert.equal(costText(1.234), '$1.23');
});

test('the orb says what waits on the owner, or what it does', () => {
  const ask = { kind: 'ask', state: 'open', title: 'It wants to run npm test' };
  assert.equal(orbStatus({ items: [ask], meta: { busy: true } }), 'Needs your OK: run npm test');
  const work = { kind: 'work', title: 'Read 2 files', steps: [{ title: 'Read a.mjs' }, { title: 'Read b.mjs' }] };
  assert.equal(orbStatus({ items: [work], meta: { busy: true } }), 'Working: Read b.mjs');
  assert.equal(orbStatus({ items: [], meta: { busy: true, draft: 'Hi' } }), 'Writing the answer');
  assert.equal(orbStatus({ items: [work], meta: { busy: false } }), '');
});

const work = (tool, title) => ({
  kind: 'work',
  title,
  steps: [
    { tool: 'Read', title: 'Read a.mjs' },
    { tool, title },
  ],
});
const busyWith = (...items) => ({ items, meta: { busy: true } });

test('the orb plays what it does: rest, a tool, an answer, a question, and how a turn ended', () => {
  assert.equal(orbAct(null), 'resting');
  assert.equal(orbAct({ items: [], meta: { busy: false } }), 'resting');
  assert.equal(orbAct(null, { sending: true }), 'reasoning');
  assert.equal(orbAct(busyWith()), 'reasoning');
  assert.equal(orbAct(busyWith(work('Grep', 'Search orb'))), 'searching');
  assert.equal(orbAct(busyWith(work('Bash', 'npm test'))), 'testing');
  assert.equal(orbAct({ items: [], meta: { busy: true, draft: 'Hi' } }), 'writing');
  assert.equal(orbAct({ items: [work('Grep', 'Search orb')], meta: { busy: true, draft: 'Hi' } }), 'writing');
  const ask = { kind: 'ask', state: 'open', title: 'It wants to run npm test' };
  assert.equal(orbAct(busyWith(work('Bash', 'npm test'), ask)), 'asking');
  assert.equal(orbAct({ items: [], meta: { busy: false } }, { ended: 'done' }), 'done');
  assert.equal(orbAct(busyWith(), { ended: 'done' }), 'reasoning', 'a new turn takes the tick away');
});

test('the orb and the box stay on the screen', () => {
  const screen = { w: 1200, h: 800 };
  assert.deepEqual(clampOrb({ x: 5000, y: -40 }, screen), { x: 1128, y: 48 });
  assert.deepEqual(clampBox({ x: -10, y: 700, w: 100, h: 2000 }, screen), { x: 8, y: 48, w: 340, h: 744 });
});

test('the chat opens beside the orb, on the side with room', () => {
  const screen = { w: 1200, h: 800 };
  const size = { w: 480, h: 600 };
  assert.deepEqual(boxBeside({ x: 20, y: 700 }, size, screen), {
    x: 94,
    y: 164,
    w: 480,
    h: 600,
    sides: { x: 'right', y: 'up' },
  });
  assert.deepEqual(boxBeside({ x: 1100, y: 60 }, size, screen), {
    x: 610,
    y: 60,
    w: 480,
    h: 600,
    sides: { x: 'left', y: 'down' },
  });
  assert.deepEqual(sidesFor({ x: 600, y: 300 }, size, screen), { x: 'right', y: 'down' });
  const tight = boxBeside({ x: 20, y: 300 }, size, { w: 1200, h: 500 }, { x: 'right', y: 'up' });
  assert.equal(tight.h, 360);
  assert.equal(tight.y, 48);
});

test('each view offers its own first questions, and the feature view shares them', () => {
  assert.equal(startersOf('codebase').length, 3);
  assert.notDeepEqual(startersOf('codebase'), startersOf('design'));
  assert.deepEqual(startersOf('inspector'), startersOf('feature'));
  assert.deepEqual(startersOf('nowhere'), ['What does this page show?', 'What should I do next?']);
});

test('past chats say when they last changed', () => {
  const now = new Date(2026, 11, 19, 15, 30).getTime();
  assert.equal(whenText(now - 20e3, now), 'just now');
  assert.equal(whenText(now - 12 * 60e3, now), '12 min ago');
  assert.equal(whenText(new Date(2026, 11, 19, 9, 5).getTime(), now), '09:05');
  assert.equal(whenText(new Date(2026, 11, 17, 9, 5).getTime(), now), 'Thu 09:05');
  assert.equal(whenText(null, now), '');
});

void test('a draft followed to its view takes its conversation there, and nothing else does', () => {
  assert.equal(carriedTo({ view: 'codebase', id: 't1' }, 'codebase'), 't1');
  assert.equal(carriedTo({ view: 'feature', id: 't1' }, 'inspector'), 't1');
  assert.equal(carriedTo({ view: 'codebase', id: 't1' }, 'ui'), null);
  assert.equal(carriedTo({ view: 'codebase', id: null }, 'codebase'), null);
  assert.equal(carriedTo(null, 'codebase'), null);
});
