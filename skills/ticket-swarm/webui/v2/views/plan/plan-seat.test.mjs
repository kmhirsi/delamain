import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find } from '../agents/agent-test-dom.mjs';

const { planItems, seatStage } = await import('./plan-seat.mjs');

const IMPACT = {
  story: { text: 'As a reader, I want a dark theme' },
  files: [
    { path: 'src/theme.js', change: 'edit', area: 'Tokens', read: true },
    { path: 'src/page.js', change: 'edit', area: 'Pages', read: false },
    { path: 'src/new.js', change: 'new', area: 'Pages', read: false },
  ],
  places: [{ id: 'settings', change: 'edit' }],
};

const host = (el) => find(el, (one) => one.dataset.seat === 'code');

const session = (more) => ({ id: 's', impact: IMPACT, screens: [], ...more });

test('an item says when it changed after the approval, and when the planner did not read the file', () => {
  const signed = { code: { changes: [{ kind: 'file', key: 'src/theme.js' }] } };
  const says = planItems(session({ signatures: signed }), 'code').map(({ name, why }) => [name, why]);

  assert.deepEqual(says, [
    ['theme.js', 'Changed since you approved it'],
    ['page.js', 'The planner did not read this file'],
    ['new.js', null],
  ]);
  assert.deepEqual(
    planItems(session(), 'story').map(({ key }) => key),
    ['place:settings'],
  );
});

test('the stage of a part is one host that stays, with the estimate over it until there is an impact', () => {
  const asked = [];
  const fx = { impact: (text) => asked.push(text) };
  const before = seatStage(session({ impact: null }), fx, 'code');
  const button = find(before, (el) => el.dataset.item === 'estimate-impact');
  button.fire('click');
  const after = seatStage(session(), fx, 'code');

  assert.deepEqual(asked, ['']);
  assert.match(before.textContent, /this is the code as it is/u);
  assert.match(before.textContent, /marks the changes, a long one/u);
  assert.equal(host(after), host(seatStage(session(), fx, 'code')));
  assert.equal(after.querySelector('.pf-strip'), null);
});

test('from the first second the plan opens on Questions and says that the planner works', async () => {
  const { planDock, planFrame } = await import('./plan-frame.mjs');
  const begun = { id: 'new', idea: 'Remote control', state: 'thinking', decisions: [], outline: [], costUsd: 0 };
  const frame = planFrame(begun, {});

  assert.equal(frame.dataset.part, 'interview');
  assert.match(frame.textContent, /reads the code, then asks its first questions/u);
  assert.match(planDock(begun, {}).el.textContent, /[Tt]hinking|[Ww]orking|[Ww]riting/u);
});

test('the strip says what the last impact turn of the repo cost', () => {
  const strip = seatStage(session({ impact: null, impactCost: { usd: 10.11, ms: 536e3 } }), {}, 'code');
  assert.match(strip.textContent, /about \$10 and 9 min last time/u);
});
