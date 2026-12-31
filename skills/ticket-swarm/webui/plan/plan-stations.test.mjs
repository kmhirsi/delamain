import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterOf, nowOf, stationFor, worksAt, STATION_IDS, stationsOf, turnAfter } from './plan-stations.mjs';

const settled = (id) => ({ id, question: `${id}?`, answer: 'yes', status: 'settled' });
const ticket = (id) => ({ id, title: id, body: '', blockedBy: [] });

const asking = { id: 's', decisions: [settled('a'), { id: 'b', question: 'b?', answer: null, status: 'asking' }] };
const scoped = { id: 's', decisions: [settled('a'), settled('b')], draft: { tickets: [] }, scopeState: 'open' };
const approved = { ...scoped, scopeState: 'approved' };
const design = {
  ...approved,
  screens: [{ id: 'home' }, { id: 'phone' }],
  impact: { story: { stories: [1] }, places: [1, 2], ways: [], files: [], waits: ['code'] },
};
const whole = {
  ...design,
  impact: { ...design.impact, waits: undefined, files: [1, 2], interfaces: [1] },
  signoff: { story: true, ui: true },
};
const signed = { ...whole, signoff: { story: true, ui: true, code: true } };
const cut = { ...signed, draft: { tickets: [ticket('one'), ticket('two')] } };
const onBoard = { ...cut, published: { parent: 9, created: [{ number: 1 }, { number: 2 }], complete: true } };

const states = (session) => Object.fromEntries(stationsOf(session).map((one) => [one.id, one.state]));
const of = (session, id) => stationsOf(session).find((one) => one.id === id);

test('the plan stands at the first station that is not done, in one order', () => {
  assert.deepEqual(STATION_IDS, ['idea', 'interview', 'spec', 'ui', 'story', 'code', 'tickets', 'build']);
  const steps = [
    [asking, 'interview'],
    [scoped, 'spec'],
    [approved, 'ui'],
    [design, 'ui'],
    [{ ...design, signoff: { ui: true } }, 'story'],
    [{ ...design, signoff: { story: true, ui: true } }, 'code'],
    [whole, 'code'],
    [signed, 'tickets'],
    [cut, 'tickets'],
    [onBoard, 'build'],
  ];
  for (const [session, now] of steps) {
    assert.equal(nowOf(session), now);
  }
});

test('a station after this one is locked, and says what opens it', () => {
  assert.deepEqual(
    stationsOf(asking)
      .filter((one) => one.open)
      .map((one) => one.id),
    ['idea', 'interview'],
  );
  assert.equal(of(asking, 'code').why, 'Opens when the questions are answered.');
  assert.equal(of(scoped, 'story').why, 'Opens when Scope is approved.');
  assert.equal(of(signed, 'build').why, 'Opens when Tickets are on the board.');
  assert.equal(stationFor(asking, 'code'), 'interview', 'a link to a locked station opens the current one');
  assert.equal(stationFor(whole, 'spec'), 'spec', 'a done station opens');
});

test('the three views of the contract open together, and the tickets wait for all of them', () => {
  assert.deepEqual(
    ['ui', 'story', 'code'].map((id) => [states(approved)[id], of(approved, id).open]),
    [
      ['now', true],
      ['open', true],
      ['open', true],
    ],
  );
  assert.equal(stationFor(approved, 'code'), 'code');
  assert.equal(worksAt(approved, 'code'), true);
  assert.equal(of(approved, 'code').why, '');
  assert.equal(of(approved, 'tickets').why, 'Opens when UI, UX and Architecture are approved.');
  const codeFirst = { ...whole, signoff: { code: true } };
  assert.equal(states(codeFirst).code, 'done');
  assert.equal(states(codeFirst).story, 'open');
  assert.equal(nowOf(codeFirst), 'ui');
  assert.equal(of({ ...codeFirst, signoff: { code: true, ui: true } }, 'tickets').why, 'Opens when UX is approved.');
  assert.equal(worksAt(scoped, 'code'), false, 'the scope comes first');
});

test('a done station says what came out of it', () => {
  assert.equal(of(scoped, 'interview').result, '2 answers');
  assert.equal(of(approved, 'spec').result, 'approved');
  assert.equal(of(signed, 'story').result, '3 changes');
  assert.equal(of(signed, 'ui').result, '2 drawings');
  assert.equal(of(signed, 'code').result, '3 changes');
  assert.equal(of(onBoard, 'tickets').result, '2 on the board');
});

test('a plan with no screen skips UI', () => {
  const lean = { ...whole, screens: [], signoff: { story: true } };
  assert.equal(states(lean).ui, 'skipped');
  assert.equal(nowOf(lean), 'code');
  assert.match(of(lean, 'ui').why, /no screen/u);
  assert.equal(of(lean, 'ui').open, false);
});

test('a change to an earlier station goes back to it, and holds the later ones open to read', () => {
  const reopened = { ...cut, scopeState: 'changed' };
  assert.equal(nowOf(reopened), 'spec');
  assert.equal(of(reopened, 'spec').changed, true);
  assert.equal(states(reopened).code, 'held');
  assert.equal(of(reopened, 'code').open, true);
  assert.deepEqual(
    afterOf(reopened, 'story').map((one) => one.id),
    ['tickets'],
    'a change to one view asks for no other approval',
  );
});

test('a create that stopped half way stays at the tickets', () => {
  const part = { parent: 9, created: [{ number: 1 }], steps: [] };
  assert.equal(nowOf({ ...cut, published: part }), 'tickets');
  assert.equal(nowOf({ ...onBoard, publishing: true }), 'tickets');
});

test('an approval starts the turn of the next station, once', () => {
  const drawing = { ...design, signoff: { story: true } };
  assert.equal(turnAfter(scoped), null, 'the scope waits for its approval');
  assert.equal(turnAfter(approved), 'impact');
  assert.equal(turnAfter(design), 'draw', 'the screens are drawn before UX is approved');
  assert.equal(turnAfter(drawing), 'draw');
  const drawn = [
    { screen: 'home', versions: [{ version: 1 }] },
    { screen: 'phone', versions: [], running: true },
  ];
  assert.equal(turnAfter({ ...drawing, mockups: drawn }), null);
  assert.equal(turnAfter({ ...drawing, mockups: drawn, signoff: { story: true, ui: true } }), 'impact');
  assert.equal(turnAfter(signed), 'cut');
  assert.equal(turnAfter(cut), null, 'the tickets wait for Create');
  assert.equal(turnAfter(onBoard), null, 'the build waits for the owner');
});

test('no turn starts while an agent works on the plan', () => {
  assert.equal(turnAfter({ ...approved, state: 'thinking' }), null);
  assert.equal(turnAfter({ ...approved, impactRunning: true }), null);
  assert.equal(turnAfter({ ...approved, cascade: { state: 'running' } }), null);
});

test('a plan of before the scope was approved by hand stands past it once it has tickets or a contract', () => {
  const old = Object.assign({}, whole, { scopeState: undefined });
  assert.equal(nowOf(old), 'code');
  assert.equal(nowOf({ ...scoped, scopeState: undefined }), 'spec');
});
