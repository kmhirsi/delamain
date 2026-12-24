import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonOf, fakeFetch } from '../agents/agent-test-dom.mjs';

const { contextOf } = await import('./facts.mjs');
const { humanActs, humanParts, humanSay } = await import('./human-box.mjs');
const { catchUpBox, landingParts } = await import('./landing-box.mjs');
const { drawParts } = await import('./parts.mjs');

mock.timers.enable({ apis: ['setTimeout'] });
fakeFetch({ 'GET /proofs': () => ({ milestones: {} }) });
const settle = () => new Promise((resolve) => setImmediate(resolve));

const NOW = new Date().toISOString();
const done = { n: 1, title: 'Write the file', state: 'done' };
const humanOf = (n, more = {}) => ({ n, title: 'Look at it', state: 'ready', planned: 'Human', turn: true, ...more });
const nothing = () => {};

function contextFor(tickets, { model = {}, ...more } = {}) {
  const feature = { n: 7, title: 'Export', tickets, done: 1, total: tickets.length, ...more };
  return contextOf(feature, { features: [feature], ...model });
}

function box(parts) {
  const el = document.createElement('section');
  drawParts(el, parts);
  return el;
}

const partOf = (el, id) => el.querySelector(`[data-part="${id}"]`);
const rowsIn = (el) => el.querySelectorAll('li').map((li) => li.textContent);
const tools = (more = {}) => ({ acts: {}, failures: () => 0, redraw: nothing, ...more });

test('the box of a ticket for a person says whose turn it is and has the two answers', () => {
  const ticket = humanOf(20, { demo: { state: 'pass', attempt: 1, note: 'Seen on a phone too' } });
  const context = contextFor([done, ticket]);
  const el = box(humanParts(ticket, context, tools()));

  assert.equal(humanSay(ticket, context.kinds.get(20)), 'Your turn');
  assert.equal(partOf(el, 'why').textContent, 'The demo is ready to look at. Seen on a phone too.');
  assert.ok(partOf(el, 'team'));
  assert.ok(buttonOf(el, 'Approve') && buttonOf(el, 'Send back'));
  assert.equal(buttonOf(el, 'Show me'), undefined);
});

test('a ticket without a demo offers one, and it is recorded for that ticket', async () => {
  const ticket = humanOf(21);
  const shown = [];
  const acts = { show: (context, milestone) => shown.push([context.feature.n, milestone]) };
  buttonOf(humanActs(ticket, contextFor([done, ticket]), tools({ acts })), 'Show me').fire('click');
  await settle();

  assert.deepEqual(shown, [[7, 'human-21']]);
});

test('an answer is on its way after it was sent, and comes back when it failed', async () => {
  const ticket = humanOf(22);
  const context = contextFor([done, ticket]);
  let failed = 0;
  const own = tools({ acts: { approve: (_context, _ticket, sent) => sent() }, failures: () => failed });
  buttonOf(humanActs(ticket, context, own), 'Approve').fire('click');
  await settle();

  assert.equal(humanActs(ticket, context, own).textContent, 'Your answer is on its way');
  failed = 1;
  assert.ok(buttonOf(humanActs(ticket, context, own), 'Approve'));
});

test('a ticket behind an open one and one that is approved take no answer', () => {
  const held = humanOf(23, { openBlockers: [1] });
  const ended = humanOf(24, { state: 'done' });
  const context = contextFor([done, held, ended]);

  assert.equal(humanActs(held, context, tools()), null);
  assert.equal(humanActs(ended, context, tools()), null);
  assert.equal(humanSay(ended, 'done'), 'Approved');
});

test('while the demo runs its steps show live', () => {
  const ticket = humanOf(25, { demo: { state: 'run', attempt: 1, since: NOW } });
  const el = box(humanParts(ticket, contextFor([done, ticket]), tools()));

  assert.equal(partOf(el, 'live').querySelector('.ex-steps').dataset.feed, 'p7/7/demonstrator/demo-human-25');
  assert.equal(humanSay(ticket), 'The demo runs, just started');
});

const landingBox = (own) =>
  box(landingParts(contextFor([done], { landing: { beat: NOW, since: NOW, ...own } }), tools()));

test('before the last ticket lands the box says what the landing will do', () => {
  const el = box(landingParts(contextFor([done, humanOf(26)]), tools()));

  assert.equal(partOf(el, 'why'), null);
  assert.equal(partOf(el, 'plan').querySelectorAll('li').length, 4);
  assert.match(partOf(el, 'head').textContent, /You get one notice/u);
});

test('done tickets that nothing lands can be landed from the box', async () => {
  const landed = [];
  const context = contextFor([done], { model: { inbox: [{ kind: 'land', key: 'p7' }] } });
  const el = box(landingParts(context, tools({ acts: { land: ({ feature }) => landed.push(feature.n) } })));
  buttonOf(el, 'Prepare the review').fire('click');
  await settle();

  assert.deepEqual(landed, [7]);
});

test('CI and the demo show together, each check with its link', () => {
  const checks = [
    { name: 'lint', bucket: 'pass', link: 'https://ci.test/1' },
    { name: 'unit', bucket: 'pending' },
  ];
  const pr = { n: 31, url: 'https://pr.test' };
  const el = landingBox({ step: 'ci', state: 'run', checks, demo: { state: 'run' }, pr });

  assert.deepEqual(rowsIn(partOf(el, 'ci')), ['lint', 'unit']);
  assert.equal(partOf(el, 'ci').querySelector('a').getAttribute('href'), 'https://ci.test/1');
  assert.ok(partOf(el, 'demo').querySelector('.ex-steps'));
  assert.equal(partOf(el, 'foot').textContent, 'Pull request #31');
});

test('gaps that are fixed are named by their ticket', () => {
  const el = landingBox({ step: 'ci', state: 'fixing', fixes: [1, 99], demo: { state: 'done', verdict: 'GAPS' } });
  const links = partOf(el, 'demo')
    .querySelectorAll('a')
    .filter((a) => /sel=/u.test(a.getAttribute('href')));

  assert.deepEqual(
    links.map((a) => a.textContent),
    ['Write the file', '#99'],
  );
});

test('a landing that is held or died says why and can go on', () => {
  const held = landingBox({ step: 'ci', state: 'held', reason: 'CI failed: lint' });
  const died = landingBox({ step: 'ci', state: 'run', beat: '2020-01-01T00:00:00Z' });

  assert.match(partOf(held, 'why').textContent, /CI failed: lint/u);
  assert.match(partOf(died, 'why').textContent, /stopped before the review was complete/u);
  assert.ok(buttonOf(held, 'Go on') && buttonOf(died, 'Go on'));
});

test('a complete review leads to the demo and to what changed', () => {
  const ready = partOf(landingBox({ step: 'ready', state: 'done' }), 'ready');

  assert.deepEqual(
    ready.querySelectorAll('a').map((a) => a.getAttribute('href')),
    ['#feature/7?lens=demo', '#feature/7?lens=code'],
  );
});

const catchUpEl = (catchUp, acts = {}) =>
  box(catchUpBox(contextFor([done, humanOf(27)], { model: { parents: { 7: { catchUp } } } }), tools({ acts })));

test('a catch-up at the gates shows its commands, the share that ran and its last lines', () => {
  const el = catchUpEl({
    phase: 'gates',
    steps: [{ step: 'merging', ms: 4000 }],
    gate: { i: 2, pct: 40 },
    cmds: ['npm run check', 'npm test'],
    lines: ['a', 'b', 'c', 'd', 'e'],
  });

  assert.ok(rowsIn(partOf(el, 'steps')).includes('Gates40%'));
  assert.deepEqual(rowsIn(partOf(el, 'gates')), ['npm run check', 'npm test', 'b', 'c', 'd', 'e']);
  assert.equal(partOf(el, 'why'), null);
});

test('a catch-up in line says who is before it, and one with conflicts shows its merger', () => {
  const waits = catchUpEl({ phase: 'waiting', waitingOn: { name: '#12 Import' } });
  const merges = catchUpEl({ phase: 'merger', agent: { key: 'p7-catchup', n: 7, role: 'merger' } });

  assert.match(partOf(waits, 'steps').textContent, /In line behind #12 Import/u);
  assert.equal(partOf(merges, 'merger').querySelector('.ex-steps').dataset.feed, 'p7-catchup/7/merger/');
});

test('a catch-up that failed names the tests and can be tried again', async () => {
  const again = [];
  const el = catchUpEl(
    { phase: 'failed', reason: '2 tests failed', steps: [{ step: 'gates' }], failedTests: ['a', 'b'], tail: 'not ok' },
    { catchup: ({ feature }) => again.push(feature.n) },
  );
  buttonOf(el, 'Try again').fire('click');
  await settle();

  assert.match(partOf(el, 'why').textContent, /2 tests failed/u);
  assert.equal(partOf(el, 'steps').querySelector('pre').textContent, 'not ok');
  assert.deepEqual(again, [7]);
});

test('a part of a box is drawn again only when what it shows changed', () => {
  const el = document.createElement('section');
  let n = 0;
  const part = (id, seen) => ({ id, seen, draw: () => [String((n += 1))] });
  drawParts(el, [part('a', 1), part('b', 1)]);
  drawParts(el, [part('b', 1), part('a', 2)]);

  assert.deepEqual(
    el.children.map((c) => [c.dataset.part, c.textContent]),
    [
      ['b', '2'],
      ['a', '3'],
    ],
  );
  drawParts(el, [part('a', 2)]);
  assert.equal(el.children.length, 1);
});
