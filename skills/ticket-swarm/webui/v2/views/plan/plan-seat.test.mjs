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

test('the stage of a part is one host that stays, with the planner over it until its part is written', () => {
  const fx = { impacting: true };
  const before = seatStage(session({ impact: null }), fx, 'code');
  const after = seatStage(session(), fx, 'code');

  assert.equal(before.dataset.wait, 'code');
  assert.match(before.textContent, /What changes in the code to do that/u);
  assert.equal(host(after), host(seatStage(session(), fx, 'code')));
  assert.equal(after.dataset.wait, undefined);
});

test('from the first second the plan opens on Questions and says that the planner works', async () => {
  const { planDock, planFrame } = await import('./plan-frame.mjs');
  const begun = { id: 'new', idea: 'Remote control', state: 'thinking', decisions: [], outline: [], costUsd: 0 };
  const frame = planFrame(begun, {});

  assert.equal(frame.dataset.part, 'interview');
  assert.match(frame.textContent, /reads the code, then asks its first questions/u);
  assert.match(planDock(begun, {}).el.textContent, /The planner reads the code, then asks its first questions/u);
});

test('a component that was drawn again after the approval says so, and its drawing is no item of its own', () => {
  const screens = [{ id: 'component-switch', title: 'Switch component', component: 'Switch' }];
  const impact = { components: [{ name: 'Switch', change: 'extend' }] };
  const signatures = { ui: { changes: [{ kind: 'mockup', key: 'component-switch' }] } };
  const says = planItems(session({ impact, screens, signatures }), 'ui').map(({ key, why }) => [key, why]);

  assert.deepEqual(says, [['component:Switch', 'Changed since you approved it']]);
});

test('a component whose approval was taken back says that you did it', () => {
  const screens = [{ id: 'component-switch', title: 'Switch component', component: 'Switch' }];
  const impact = { components: [{ name: 'Switch', change: 'extend' }] };
  const signatures = { ui: { changes: [{ kind: 'mockup', key: 'component-switch', change: 'removed' }] } };
  assert.equal(planItems(session({ impact, screens, signatures }), 'ui')[0].why, 'You took back its approval');
});

test('the UX map gets the approved version of a drawing, else the last one, and no component', async () => {
  const plan = {
    id: 'p',
    screens: [
      { id: 'a', title: 'Settings' },
      { id: 'b', title: 'Notes' },
      { id: 'c', title: 'Colours', component: 'Swatch' },
      { id: 'd', title: 'Empty' },
    ],
    mockups: [
      { screen: 'a', approved: 1, versions: [{ version: 1 }, { version: 2 }] },
      { screen: 'b', versions: [{ version: 1 }, { version: 2 }] },
      { screen: 'c', versions: [{ version: 1 }] },
      { screen: 'd', versions: [] },
    ],
  };
  const { drawingsOf } = await import('./plan-seat.mjs');
  assert.deepEqual(drawingsOf(plan), {
    a: { title: 'Settings', approved: true, src: '/plan/mockup.png?id=p&screen=a&v=1' },
    b: { title: 'Notes', approved: false, src: '/plan/mockup.png?id=p&screen=b&v=2' },
  });
});
