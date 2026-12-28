import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftDigest, draftThreats, threatChanges } from './threat-draft.mjs';
import { confirmedText, hashOf } from './threat-model.mjs';

const FILES = {
  'src/door.go': 'package door\n\nfunc open() {\n\tlisten()\n}\n',
  'src/lock.go': 'package door\n\nfunc check() {}\n',
  'src/lock_test.go': 'package door\n\nfunc TestCheck(t *testing.T) {}\n',
};
const tree = { has: (file) => file in FILES, textOf: (file) => FILES[file] };

const WAY = { file: 'src/door.go', line: 4, text: 'listen()' };
const TESTED = { kind: 'tested', file: 'src/lock_test.go', line: 3, text: 'func TestCheck(t *testing.T) {}' };
const threat = (over = {}) => ({
  id: 'walk-in',
  title: 'Someone walks in',
  from: 'guest',
  to: 'safe',
  state: 'guarded',
  in: [WAY],
  guard: { file: 'src/lock.go', line: 3, text: 'func check() {}' },
  why: 'Each guest is checked.',
  proof: [TESTED],
  ...over,
});
const model = (over = {}) => ({
  confirmed: null,
  actors: [{ id: 'guest', name: 'A guest', holds: 'a bell to ring' }],
  assets: [{ id: 'safe', name: 'The safe' }],
  threats: [threat()],
  ...over,
});
const text = (value) => JSON.stringify(value);
const draft = (after, before = null) => draftThreats({ before: before && text(before), after: text(after) }, tree);
const refused = (over) => {
  const { ok, error } = draft(model({ threats: [threat(over)] }));
  assert.equal(ok, false);
  return error;
};
const OPEN = { state: 'open', guard: undefined, proof: undefined };

test('a draft whose places are in the code is taken, never confirmed', () => {
  const made = draft(model());
  assert.equal(made.ok, true);
  assert.equal(JSON.parse(made.text).confirmed, null);
  assert.equal(JSON.parse(made.text).threats[0].proof[0].line, 3);
});

test('a wrong line number of a quoted line is set right', () => {
  const made = draft(model({ threats: [threat({ in: [{ ...WAY, line: 1 }] })] }));
  assert.equal(JSON.parse(made.text).threats[0].in[0].line, 4);
});

test('a threat must cite a real file and a real line', () => {
  assert.match(refused({ in: [{ ...WAY, file: 'src/gone.go' }] }), /"src\/gone\.go", and the repo has no such file/u);
  assert.match(refused({ in: [{ file: 'src/door.go' }] }), /needs the "line" in src\/door\.go and the "text"/u);
  assert.match(refused({ in: [{ ...WAY, text: 'serve()' }] }), /no longer has the line "serve\(\)"/u);
});

test('"guarded" must name a guard and "tested" a test, both in the code', () => {
  assert.match(refused({ guard: undefined }), /is guarded and names no "guard"/u);
  assert.match(refused({ guard: { file: 'src/lock.go' } }), /The guard of threat "walk-in" needs the "line"/u);
  assert.match(refused({ proof: [{ kind: 'tested', file: 'src/lock_test.go' }] }), /The test of .* needs the "line"/u);
  assert.match(refused({ proof: [{ ...TESTED, text: 'func TestGone()' }] }), /no longer has the line/u);
  assert.match(refused({ proof: [{ ...WAY, kind: 'tested' }] }), /which is no test/u);
});

test('an agent confirms nothing, checks nothing for the owner and accepts no risk', () => {
  const own = { at: '2026-12-27', model: draftDigest(text(model())) };
  assert.match(draft(model({ confirmed: own })).error, /written when the owner presses Confirm/u);
  const checked = { kind: 'verified', file: 'src/lock.go', at: '2026-12-27', hash: hashOf(FILES['src/lock.go']) };
  assert.match(refused({ proof: [checked] }), /Only the owner can say that/u);
  assert.match(refused({ ...OPEN, state: 'accepted', accepted: 'fine' }), /Only the owner accepts a risk/u);
  assert.match(refused({ acceptedAt: '2026-12-27' }), /which only the owner's button writes/u);
});

test('an update keeps what the owner said, and the confirm no longer covers it', () => {
  const checked = { kind: 'verified', file: 'src/lock.go', at: '2026-12-01', hash: hashOf(FILES['src/lock.go']) };
  const accepted = threat({ ...OPEN, id: 'peek', state: 'accepted', accepted: 'A toy.', acceptedAt: '2026-12-01' });
  const first = text(model({ threats: [threat({ proof: [TESTED, checked] }), accepted] }));
  const before = JSON.parse(confirmedText(first, { digest: draftDigest(first), at: '2026-12-01' }));
  const added = { ...before, confirmed: null, threats: [...before.threats, threat({ ...OPEN, id: 'new-one' })] };
  const made = draft(added, before);
  assert.equal(made.ok, true, made.error);
  assert.deepEqual(JSON.parse(made.text).confirmed, before.confirmed);
  assert.notEqual(draftDigest(made.text), before.confirmed.model);
  const [held, peek, fresh] = added.threats;
  const other = { ...added, threats: [held, { ...peek, accepted: 'Better words.' }, fresh] };
  assert.match(draft(other, before).error, /Only the owner accepts a risk/u);
});

test('a draft with nothing in a list, or that is no model at all, says so', () => {
  assert.match(draft(model({ threats: [] })).error, /"threats" is empty/u);
  assert.match(draftThreats({ before: null, after: 'hello' }, tree).error, /is no JSON/u);
  assert.match(draft([]).error, /must hold one object/u);
});

test('many mistakes are told in one answer that is not endless', () => {
  const threats = Array.from({ length: 20 }, (_, at) => threat({ id: `t-${at}`, in: [{ file: 'no.go' }] }));
  const { error } = draft(model({ threats }));
  assert.equal(error.split('\n').length, 14);
  assert.match(error, /And 8 more\.$/u);
});

test('the changes name what is new, changed and gone', () => {
  const old = text(model({ threats: [threat(), threat({ id: 'old', title: 'Old' })] }));
  const now = text(
    model({
      assets: [
        { id: 'safe', name: 'The safe' },
        { id: 'name', name: 'Your good name' },
      ],
      threats: [threat({ why: 'Other.' }), threat({ id: 'fresh' })],
    }),
  );
  assert.deepEqual(threatChanges(old, now), {
    threats: { 'walk-in': 'changed', fresh: 'new' },
    sides: { guest: 'same', safe: 'same', name: 'new' },
    removed: [{ id: 'old', title: 'Old' }],
  });
  assert.deepEqual(threatChanges(null, old).threats, { 'walk-in': 'new', old: 'new' });
});

test('an actor must come with what they already have, and one the owner has kept is left as it is', () => {
  const vague = model({ actors: [{ id: 'guest', name: 'A guest', holds: 'access' }] });
  assert.match(draft(vague).error, /"guest" in "actors" needs "holds"/u);
  const old = model({ actors: [{ id: 'guest', name: 'A guest' }] });
  assert.equal(draft({ ...old, threats: [threat(OPEN)] }, old).ok, true);
});
