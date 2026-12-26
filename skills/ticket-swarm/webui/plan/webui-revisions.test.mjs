import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { signOff, unsigned } from './webui-impact.mjs';
import { approveScope, compareRevisions, loadSession, patchSession, restore } from './webui-plan.mjs';
import { answeredWords, isSigned, revise, revisionsFor, scopeState, signedMap, staleOf } from './webui-revisions.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'revisions-'));

function sessionIn(home, session) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${session.id}.json`), JSON.stringify(session));
}

const IMPACT = {
  story: { text: 'As an owner, I pin a ticket.', category: 'Board', stories: [] },
  places: [{ id: 'board', change: 'extend', ok: true }],
  ways: [],
  files: [{ path: 'webui-pins.mjs', change: 'new', delta: '+70', tickets: ['one'], ok: true, read: true }],
  interfaces: [],
  deps: [],
  assets: [],
  screens: [],
  components: [],
  decisions: [],
};

const plan = (more = {}) => ({
  id: 'pins',
  idea: 'Pin tickets',
  state: 'done',
  decisions: [{ id: 'q1', question: 'Where?', answer: 'The board', status: 'settled' }],
  outline: [],
  draft: { title: 'Pins', body: '', tickets: [{ id: 'one', title: 'Pins', body: 'b', model: 'Tier 2' }] },
  impact: IMPACT,
  ...more,
});

test('a session saved before revisions loads, and its old sign-offs still count', () => {
  const home = tmp();
  sessionIn(home, plan({ signoff: { story: true, code: true } }));
  const session = loadSession({ home, id: 'pins' });
  assert.deepEqual(unsigned(session), []);
  assert.deepEqual(revisionsFor(session), {
    revisions: [],
    rev: 0,
    scopeState: 'approved',
    signoff: { story: true, code: true, ui: false },
    signatures: {
      story: { signedAt: null, changed: false, changes: [] },
      code: { signedAt: null, changed: false, changes: [] },
    },
  });
});

test('revise numbers each revision, keeps its snapshot and finds the parts that changed', () => {
  const one = revise(plan(), { by: 'you', what: '  The   idea ', parts: ['interview'], costUsd: 0.31 });
  assert.deepEqual(
    one.revisions.map(({ snap: _snap, at: _at, ...r }) => r),
    [{ n: 1, by: 'you', what: 'The idea', parts: ['interview'], costUsd: 0.31 }],
  );
  assert.equal(one.revisions[0].snap.impact.files[0].delta, '+70');
  const files = [{ ...IMPACT.files[0], delta: '+96' }];
  const two = revise({ ...one, impact: { ...IMPACT, files } }, { by: 'planner', what: 'Impact again', costUsd: 0.26 });
  assert.deepEqual(two.revisions[1].parts, ['code'], 'only the Code lens changed');
  assert.equal(two.revisions[1].n, 2);
});

test('a signed lens whose content moves on shows as changed since signed, with what changed, and blocks Create', () => {
  const home = tmp();
  sessionIn(home, revise(plan(), { by: 'you', what: 'The idea', parts: ['interview'] }));
  signOff({ home, id: 'pins', lens: 'story' });
  const signed = signOff({ home, id: 'pins', lens: 'code' });
  assert.deepEqual(signed.signoff.code, { at: 3, hash: signed.signoff.code.hash });
  assert.match(signed.signoff.code.hash, /^[0-9a-f]{16}$/u);
  assert.deepEqual(
    signed.revisions.map((r) => [r.n, r.what, r.parts]),
    [
      [1, 'The idea', ['interview']],
      [2, 'Signed UX', ['story']],
      [3, 'Signed Architecture', ['code']],
    ],
  );
  assert.deepEqual(unsigned(signed), []);

  const rechecked = patchSession({
    home,
    id: 'pins',
    patch: (s) => ({ impact: { ...s.impact, files: [{ ...s.impact.files[0], read: false, why: 'x' }] } }),
  });
  assert.equal(isSigned(rechecked, 'code'), true);

  const moved = patchSession({
    home,
    id: 'pins',
    patch: (s) => ({
      impact: {
        ...s.impact,
        files: [{ ...s.impact.files[0], delta: '+96' }],
        interfaces: [{ name: 'POST /pins/order', change: 'new', ok: true }],
      },
    }),
    revision: { by: 'planner', what: 'Impact again', costUsd: 0.26 },
  });
  assert.deepEqual(unsigned(moved), ['code']);
  assert.deepEqual(signedMap(moved), { story: true, code: false, ui: false });
  const { signatures } = revisionsFor(moved);
  assert.deepEqual(signatures.story, { signedAt: 2, changed: false, changes: [] });
  assert.equal(signatures.code.signedAt, 3);
  assert.equal(signatures.code.changed, true);
  assert.deepEqual(
    signatures.code.changes.map((c) => [c.kind, c.key, c.change, c.was?.delta, c.now?.delta]),
    [
      ['file', 'webui-pins.mjs', 'changed', '+70', '+96'],
      ['interface', 'POST /pins/order', 'added', undefined, undefined],
    ],
  );
  assert.equal(moved.signoff.code.at, 3, 'the signature stays');
  assert.deepEqual(
    revisionsFor(moved).revisions.map((r) => r.signed),
    [{}, { story: 'signed' }, { story: 'signed', code: 'signed' }, { story: 'signed', code: 'changed' }],
    'each revision says which lenses were signed then',
  );

  const back = restore({ home, id: 'pins', rev: 3, part: 'code' });
  assert.deepEqual(unsigned(back), []);
  assert.deepEqual(back.revisions.map((r) => [r.n, r.by, r.what, r.parts, r.costUsd, r.restored]).slice(-1), [
    [5, 'you', 'Only Architecture back to r3', ['code'], 0, 3],
  ]);
  assert.equal(back.impact.files[0].delta, '+70');
  assert.equal(back.revisions.length, 5, 'nothing is deleted');

  const compared = compareRevisions({ home, id: 'pins', rev: 3, to: 4 });
  assert.deepEqual(compared.parts.code.signedThen, true);
  assert.deepEqual(compared.parts.code.signedNow, false);
  assert.deepEqual(
    compared.parts.code.changes.map((c) => c.kind),
    ['file', 'interface'],
  );
  assert.deepEqual(compared.parts.story, { changes: [], signedThen: true, signedNow: true });
});

test('a lens with a failed item cannot be signed; taking a sign-off back is a revision', () => {
  const home = tmp();
  sessionIn(home, plan({ impact: { ...IMPACT, files: [{ ...IMPACT.files[0], ok: false, why: 'No such file' }] } }));
  assert.throws(() => signOff({ home, id: 'pins', lens: 'code' }), /do not check/u);
  signOff({ home, id: 'pins', lens: 'story' });
  const back = signOff({ home, id: 'pins', lens: 'story', on: false });
  assert.equal(back.signoff.story, undefined);
  assert.deepEqual(
    back.revisions.map((r) => r.what),
    ['Signed UX', 'Took back the sign-off of UX'],
  );
  assert.equal(signOff({ home, id: 'pins', lens: 'story', on: false }).revisions.length, 2, 'nothing to take back');
});

test('a whole restore brings the plan back as it was, sign-offs too', () => {
  const home = tmp();
  sessionIn(home, revise(plan(), { by: 'you', what: 'The idea', parts: ['interview'] }));
  signOff({ home, id: 'pins', lens: 'story' });
  patchSession({
    home,
    id: 'pins',
    patch: (s) => ({ decisions: [{ ...s.decisions[0], answer: 'The list' }], impact: null }),
    revision: { by: 'you', what: 'Answered q1' },
  });
  const back = restore({ home, id: 'pins', rev: 2 });
  assert.equal(back.revisions.at(-1).what, 'Restored r2');
  assert.deepEqual(back.revisions.at(-1).parts, ['interview', 'story', 'code', 'ui']);
  assert.equal(back.decisions[0].answer, 'The board');
  assert.equal(back.impact.story.text, IMPACT.story.text);
  assert.equal(isSigned(back, 'story'), true);
  assert.equal(back.state, 'done');
});

test('staleOf names the parts that changed since the spec and tickets were drafted', () => {
  const drafted = revise(plan(), { by: 'planner', what: 'Drafted', parts: ['draft'], drafted: true });
  assert.equal(staleOf(drafted), null);
  assert.equal(staleOf({ ...drafted, draft: null }), null);
  const files = [{ ...IMPACT.files[0], delta: '+96' }];
  const moved = revise({ ...drafted, impact: { ...IMPACT, files } }, { by: 'planner', what: 'Impact again' });
  const stale = staleOf(moved);
  assert.equal(stale.since, 1);
  assert.deepEqual(stale.parts, ['code']);
  assert.equal(stale.count, stale.lines.length);
  assert.match(stale.lines[0], /^Architecture: /u);
});

test('the first approval of a mockup leaves the tickets as they are, another version of it does not', () => {
  const given = { ...plan(), addedScreens: [{ id: 'home', title: 'Home' }], approved: {} };
  const drafted = revise(given, { by: 'planner', what: 'Drafted', parts: ['draft'], drafted: true });
  const first = revise({ ...drafted, approved: { home: 1 } }, { by: 'you', what: 'Approved home v1', parts: ['ui'] });
  const again = revise({ ...first, approved: {} }, { by: 'planner', what: 'Drafted', parts: ['draft'], drafted: true });

  assert.equal(staleOf(first), null);
  const settled = revise({ ...again, approved: { home: 1 } }, { by: 'planner', what: 'Drafted', drafted: true });
  const other = revise({ ...settled, approved: { home: 2 } }, { by: 'you', what: 'Approved home v2', parts: ['ui'] });
  assert.deepEqual(staleOf(other)?.lines, ['UI: approved mockup home v2']);
});

test('an answer is named by its question, on one line', () => {
  const decisions = [
    { id: 'off', question: 'What happens when you\nturn it off from the phone?' },
    { id: 'life', question: `How long does the tunnel live ${'and why '.repeat(30)}?` },
  ];
  assert.equal(answeredWords(decisions, ['off']), 'Answered: What happens when you turn it off from the phone?');
  const both = answeredWords(decisions, ['off', 'life']);
  assert.match(both, /^Answered 2 questions: What happens when you turn it off from the phone\? How long/u);
  assert.ok(both.length < 150 && both.endsWith('…'), both);
});

test('the scope is open until it is approved, changed once its text moves on, and approved in a plan from before it', () => {
  const home = tmp();
  const { impact: _impact, draft, ...rest } = plan();
  sessionIn(home, { ...rest, scope: null, draft: { ...draft, tickets: [] } });
  assert.equal(scopeState(loadSession({ home, id: 'pins' })), 'open');
  const done = approveScope({ home, id: 'pins' });
  assert.equal(scopeState(done), 'approved');
  assert.equal(done.revisions.at(-1).what, 'Approved the scope');
  assert.equal(
    scopeState({ ...done, draft: { ...done.draft, tickets: draft.tickets } }),
    'approved',
    'tickets are not scope',
  );
  assert.equal(scopeState({ ...done, draft: { ...done.draft, body: 'Also on the phone.' } }), 'changed');
  assert.equal(scopeState(approveScope({ home, id: 'pins', on: false })), 'open');
  assert.equal(scopeState(plan()), 'approved', 'a plan with tickets from before the step');
  assert.equal(
    scopeState({ ...rest, draft: { ...draft, tickets: [] } }),
    'open',
    'a plan from before it, with no ticket',
  );
});

test('a scope is not approved while a question is open', () => {
  const home = tmp();
  sessionIn(home, plan({ scope: null, decisions: [{ id: 'q1', question: 'Where?', answer: null, status: 'asking' }] }));
  assert.throws(() => approveScope({ home, id: 'pins' }), /answer each question first/u);
});
