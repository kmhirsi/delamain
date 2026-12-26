import assert from 'node:assert/strict';
import { test } from 'node:test';
import { find } from '../agents/agent-test-dom.mjs';

const { gateBar, gateFor, renewGate, stepWorks } = await import('./plan-gate.mjs');

const item = (el, name) => find(el, (one) => one.dataset.item === name);
const settled = (id) => ({ id, question: `${id}?`, answer: 'yes', status: 'settled' });
const question = (id) => ({ id, question: `${id}?`, answer: null, status: 'asking' });
const ticket = (id) => ({ id, title: id, body: '', blockedBy: [] });

const asking = { id: 's', state: 'idle', decisions: [settled('a'), question('b')] };
const scoped = { id: 's', state: 'done', decisions: [settled('a')], draft: { tickets: [] }, scopeState: 'open' };
const approved = { ...scoped, scopeState: 'approved' };
const IMPACT = {
  story: { stories: [{ change: 'extend', name: 'Pin a repo', ok: true }] },
  places: [],
  ways: [],
  files: [],
  interfaces: [],
  assets: [],
  components: [],
  decisions: [],
  waits: ['code'],
};
const ux = { ...approved, impact: IMPACT, screens: [{ id: 'home', title: 'Home' }], mockups: [] };
const ui = { ...ux, signoff: { story: true } };
const drawn = { ...ui, mockups: [{ screen: 'home', versions: [{ version: 1 }] }] };
const code = {
  ...drawn,
  mockups: [{ screen: 'home', versions: [{ version: 1 }], approved: 1 }],
  impact: { ...IMPACT, waits: undefined, files: [{ change: 'edit', path: 'src/a.js', ok: true, read: true }] },
  signoff: { story: true, ui: true },
};
const signed = { ...code, signoff: { story: true, ui: true, code: true } };
const cut = { ...signed, draft: { tickets: [ticket('one'), ticket('two')] } };
const onBoard = { ...cut, published: { parent: 9, created: [{ number: 10 }, { number: 11 }], complete: true } };

const says = (session, fx, shown) => {
  const gate = gateFor(session, fx, shown);
  return [gate.kind, gate.item, gate.words];
};

test('the gate has one button, and it names the step the plan stands at', () => {
  assert.deepEqual(says(asking), ['wait', 'step-waits', 'Next: the scope']);
  assert.deepEqual(says(scoped), ['go', 'approve-scope', 'Approve the scope']);
  assert.deepEqual(says(ux), ['go', 'signoff:story', 'Approve UX']);
  assert.deepEqual(says(ui), ['go', 'draw-undrawn', 'Draw 1 screen']);
  assert.deepEqual(says(drawn), ['go', 'signoff:ui', 'Approve 1 drawing']);
  assert.deepEqual(says(code), ['go', 'signoff:code', 'Approve Architecture']);
  assert.deepEqual(says(signed), ['go', 'cut-tickets', 'Cut the tickets']);
  assert.deepEqual(says(cut), ['go', 'gate-create', 'Create 2 tickets']);
  assert.deepEqual(says(onBoard), ['go', 'delegate', 'Start the build']);
  assert.deepEqual(says(onBoard, { started: () => true }), ['go', 'open-execution', 'Open Execution']);
});

test('a press answers at once: the gate works before the server does', () => {
  const gate = gateFor(scoped, { pressing: { words: 'Approving', text: 'The UX is next.' } });
  assert.deepEqual([gate.kind, gate.words, gate.act], ['work', 'Approving', null]);
});

test('while an agent works the gate says what it does, and how far it is', () => {
  assert.equal(gateFor({ ...approved, impactRunning: true }).words, 'Marking the journeys');
  assert.equal(gateFor({ ...signed, state: 'thinking' }).words, 'Cutting the tickets');
  const two = { ...drawn, screens: [...drawn.screens, { id: 'edit', title: 'Edit' }] };
  two.mockups = [...drawn.mockups, { screen: 'edit', versions: [], running: true }];
  const gate = gateFor(two);
  assert.deepEqual([gate.kind, gate.words, gate.share], ['work', 'Drawing 1 of 2', 0.5]);
  const half = { ...cut, publishing: true, published: { parent: 9, created: [{ number: 10 }] } };
  assert.deepEqual([gateFor(half).words, gateFor(half).share], ['Creating 1 of 2', 0.5]);
  assert.equal(stepWorks(half), true);
  assert.equal(stepWorks(cut), false);
});

test('a turn that failed says why and offers one press to run it again', () => {
  const sent = [];
  const gate = gateFor({ ...scoped, error: 'The turn failed.' }, { ui: { send: (one) => sent.push(one) } });
  assert.deepEqual([gate.words, gate.tone, gate.lead], ['Try again', 'red', 'The turn failed.']);
  gate.act();
  assert.deepEqual(sent, [{}]);
  const tickets = gateFor({ ...signed, error: 'The turn failed.' });
  assert.deepEqual([tickets.words, tickets.lead], ['Cut the tickets', 'The turn failed.']);
  const priced = gateFor({ ...approved, impactCost: { usd: 10.11, ms: 536e3 } });
  assert.equal(priced.words, 'Mark the journeys');
  assert.match(priced.text, /about \$10 and 9 min last time/u);
});

test('what does not check goes to the planner in one press, and a choice holds the approval', () => {
  const asked = [];
  const bad = { ...IMPACT, places: [{ id: 'x', ok: false, why: 'No such place.' }] };
  const gate = gateFor({ ...ux, impact: bad }, { impact: (text) => asked.push(text) });
  assert.deepEqual([gate.item, gate.lead], ['fix-items', '1 thing to fix before you approve UX.']);
  gate.act();
  assert.deepEqual(asked, ['Fix the items that do not check:\n- No such place.']);
  const choice = { ...code.impact, decisions: [{ id: 'd', question: 'Left or right?' }] };
  const held = gateFor({ ...code, screens: [], impact: choice });
  assert.deepEqual([held.kind, held.lead, held.text], ['wait', '1 choice to make.', 'Left or right?']);
});

test('a part that changed after its approval asks for it again', () => {
  const gate = gateFor({ ...ux, signatures: { story: { changed: true } } });
  assert.deepEqual([gate.words, gate.tone], ['Approve UX again', 'amber']);
  assert.equal(gateFor({ ...cut, scopeState: 'changed' }).words, 'Approve the scope again');
});

test('looking back at a done station, the button leads back to the step the plan stands at', () => {
  const picked = [];
  const gate = gateFor(cut, { pick: (one) => picked.push(one) }, 'story');
  assert.deepEqual([gate.item, gate.words, gate.lead], ['next', 'Back to Tickets', 'UX is approved.']);
  assert.match(gate.text, /reopens UI, Architecture and Tickets/u);
  gate.act();
  assert.deepEqual(picked, [null]);
  assert.equal(gateFor(cut, {}, 'idea').text, 'Your words, as you typed them.');
  assert.match(gateFor(cut, { history: true }).lead, /history/u);
});

test('the same button element takes the act of the next step', () => {
  const calls = [];
  const old = gateBar(gateFor(scoped, { approveScope: () => calls.push('scope') }));
  const next = gateBar(gateFor(ux, { approvePart: (lens) => calls.push(lens) }));

  renewGate(old, next);
  item(old, 'approve-scope').fire('click');
  assert.deepEqual(calls, ['story']);
});

test('a planner turn that failed is red and offers to try again; another note only says itself', () => {
  const failed = gateFor(approved, { note: 'The answer could not be read.' });
  assert.deepEqual([failed.item, failed.tone, failed.words], ['estimate-impact', 'red', 'Try again']);
  assert.equal(failed.text, 'The answer could not be read.');
  const noted = gateFor(scoped, { note: 'Another turn runs.' });
  assert.deepEqual([noted.tone, noted.words, noted.text], ['amber', 'Approve the scope', 'Another turn runs.']);
});
