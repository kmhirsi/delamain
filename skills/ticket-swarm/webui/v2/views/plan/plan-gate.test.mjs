import assert from 'node:assert/strict';
import { test } from 'node:test';
import { find } from '../agents/agent-test-dom.mjs';

const { gateBar, gateFor, planSays, renewGate, stepWorks } = await import('./plan-gate.mjs');
const { planFacts } = await import('../../../plan/webui-plan-feed.mjs');
const { CUT_OFF } = await import('../../../plan/plan-stations.mjs');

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
  assert.deepEqual(says(ux, {}, 'story'), ['go', 'signoff:story', 'Approve UX'], 'a view of the contract at any time');
  assert.deepEqual(says(ux, {}, 'code'), ['go', 'estimate-impact', 'Find the files']);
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
  assert.equal(gateFor({ ...approved, impactRunning: true }).words, 'Listing the screens');
  assert.equal(gateFor({ ...approved, impactRunning: true }, {}, 'story').words, 'Marking the journeys');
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
  assert.equal(priced.words, 'Start the UI');
  assert.match(priced.text, /about \$10 and 9 min last time/u);
});

test('a planner that stopped with no question open says so, and one press goes on', () => {
  const sent = [];
  const page = { send: (one) => sent.push(one), ask: (...change) => sent.push(change) };
  const halted = { ...asking, state: 'asking', decisions: [settled('a')] };
  const gate = gateFor(halted, { ui: page });
  assert.deepEqual([gate.kind, gate.words, gate.tone, gate.text], ['go', 'Continue', 'red', 'Your answers are kept.']);
  gate.act();
  assert.equal(planSays(halted).state, 'fail');
  assert.equal(gateFor(halted, { ui: page, sending: true }).kind, 'work', 'the press gives no answer');
  const rounds = [{ kind: 'change', comment: 'Shorter', ticket: null }];
  const lost = gateFor({ ...cut, error: CUT_OFF, rounds }, { ui: page });
  assert.deepEqual([lost.words, lost.text], ['Continue', 'Continue sends your change again.']);
  lost.act();
  assert.deepEqual(sent, [{}, ['Shorter', null]]);
});

test('what does not check goes to the planner in one press, and a choice holds the approval', () => {
  const asked = [];
  const bad = { ...IMPACT, places: [{ id: 'x', ok: false, why: 'No such place.' }] };
  const gate = gateFor({ ...ux, impact: bad }, { impact: (...sent) => asked.push(sent) }, 'story');
  assert.deepEqual([gate.item, gate.lead], ['fix-items', '1 thing to fix before you approve UX.']);
  gate.act();
  assert.deepEqual(asked, [['Fix the items that do not check:\n- No such place.', {}, 'story']]);
  const choice = { ...code.impact, decisions: [{ id: 'd', question: 'Left or right?' }] };
  const held = gateFor({ ...code, screens: [], impact: choice });
  assert.deepEqual([held.kind, held.lead, held.text], ['wait', '1 choice to make.', 'Left or right?']);
});

test('a part that changed after its approval asks for it again', () => {
  const gate = gateFor({ ...ux, signatures: { story: { changed: true } } }, {}, 'story');
  assert.deepEqual([gate.words, gate.tone], ['Approve UX again', 'amber']);
  assert.equal(gateFor({ ...cut, scopeState: 'changed' }).words, 'Approve the scope again');
});

test('looking back at a done station, the button leads back to the step the plan stands at', () => {
  const picked = [];
  const gate = gateFor(cut, { pick: (one) => picked.push(one) }, 'story');
  assert.deepEqual([gate.item, gate.words, gate.lead], ['next', 'Back to Tickets', 'UX is approved.']);
  assert.match(gate.text, /still change it here, then approve it again/u);
  gate.act();
  assert.deepEqual(picked, [null]);
  assert.equal(gateFor(cut, {}, 'idea').text, 'Your words, as you typed them.');
  assert.match(gateFor(cut, { history: true }).lead, /history/u);
});

test('a stop before the scope: once every question is answered, the button says that the scope is next', () => {
  const picked = [];
  const gate = gateFor(scoped, { pick: (one) => picked.push(one) }, 'interview');
  assert.deepEqual([gate.item, gate.words, gate.text], ['next', 'Next: the scope', 'Nothing is open.']);
  assert.match(gate.lead, /answered\.$/u);
  gate.act();
  assert.deepEqual(picked, [null]);
  assert.match(gateFor(cut, {}, 'interview').words, /^Back to /u);
});

test('the same button element takes the act of the next step', () => {
  const calls = [];
  const old = gateBar(gateFor(scoped, { approveScope: () => calls.push('scope') }));
  const next = gateBar(gateFor(ux, { approvePart: (lens) => calls.push(lens) }, 'story'));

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

const plan = (session, more = {}) => ({ ...session, id: 's', idea: 'Dark mode', ...more });
const spoken = (session) => {
  const { state, word, short, at } = planSays(session);
  return [state, word, short, at];
};

test('a plan says in a few words what its foot asks, at the station where it stands', () => {
  const choice = { ...IMPACT, decisions: [{ id: 'd', question: 'Left or right?' }] };
  const three = { ...asking, decisions: [settled('a'), question('b'), question('c')] };
  assert.deepEqual(spoken(asking), ['need', 'Q2 asks you', 'Q2 asks you', 1]);
  assert.deepEqual(spoken(three), ['need', 'Q2 asks you · 2 open', 'Q2 asks you', 1]);
  assert.deepEqual(spoken(scoped), ['need', 'Scope to approve', 'Approve the scope', 2]);
  assert.deepEqual(spoken({ ...ux, screens: [] }), ['need', 'UX to approve', 'Approve UX', 4]);
  assert.deepEqual(spoken({ ...drawn, impact: choice }), ['need', '1 look choice to make', '1 look choice', 3]);
  assert.deepEqual(spoken(drawn), ['need', '1 drawing to approve', '1 drawing', 3]);
  assert.deepEqual(spoken(cut), ['need', '2 tickets to create', '2 tickets', 6]);
  assert.deepEqual(spoken({ ...signed, state: 'thinking' }), ['work', 'Cutting the tickets', 'Cutting the tickets', 6]);
  assert.deepEqual(spoken({ ...scoped, error: 'Usage limit.' }), ['fail', 'Stopped: Usage limit.', 'Stopped', 2]);
  assert.deepEqual(spoken({ ...signed, error: 'Usage limit.' }), ['fail', 'Stopped: Usage limit.', 'Stopped', 6]);
});

test('a press on a plan leads to the exact point that waits', () => {
  const choice = { ...IMPACT, decisions: [{ id: 'd', question: 'Left or right?' }] };
  assert.equal(planSays(plan(asking)).href, '#plan/s?tab=interview&at=question%3Ab');
  assert.equal(planSays(plan({ ...drawn, impact: choice })).href, '#plan/s?tab=ui&at=decisions');
  assert.equal(planSays(plan(drawn)).href, '#plan/s?tab=ui');
});

test('the facts that the feed carries say the same as the whole plan', () => {
  const choice = { ...IMPACT, decisions: [{ id: 'd', question: 'Left or right?' }] };
  const bad = { ...IMPACT, places: [{ id: 'x', ok: false, why: 'No such place.' }] };
  const takes = [
    { id: 'A', versions: [1] },
    { id: 'B', versions: [2] },
  ];
  const two = { ...drawn, mockups: [{ screen: 'home', takes, versions: [{ version: 1 }, { version: 2 }] }] };
  const all = [asking, scoped, approved, ux, ui, two, drawn, code, signed, cut];
  const more = [
    { ...ux, impact: bad },
    { ...drawn, impact: choice },
    { ...drawn, mockups: [{ screen: 'home', versions: [], running: true }] },
    { ...cut, mapTickets: [{ id: 'map' }, { id: 'old', dropped: true }] },
    { ...cut, scopeState: 'changed' },
    { ...ux, signatures: { story: { changed: true } } },
    { ...scoped, error: 'Usage limit.' },
    { ...approved, impactRunning: true },
    { ...asking, decisions: [settled('a')], state: 'asking', error: CUT_OFF },
    { ...asking, decisions: [], state: 'asking' },
    { ...cut, publishing: true, published: { parent: 9, created: [{ number: 10 }] } },
    { ...cut, mockups: [{ screen: 'home', versions: [{ version: 1 }], approved: 1, checksMissing: true }] },
  ];
  for (const one of [...all, ...more]) {
    assert.deepEqual(planSays(planFacts(plan(one))), planSays(plan(one)));
  }
});
