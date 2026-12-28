import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actedText, isAct } from './threat-acts.mjs';
import { confirmedText, readThreats } from './threat-model.mjs';

const FILES = { 'door.py': 'open()\n', 'lock.py': 'check()\n' };
const treeOf = (files = FILES) => ({ has: (file) => file in files, textOf: (file) => files[file] });
const base = { from: 'guest', to: 'safe', why: 'So.', in: [{ file: 'door.py', line: 1, text: 'open()' }] };
const DRAFT = JSON.stringify({
  confirmed: null,
  actors: [{ id: 'guest', name: 'A guest' }],
  assets: [{ id: 'safe', name: 'The safe' }],
  threats: [
    { ...base, id: 'open-one', title: 'Walks in', state: 'open' },
    {
      ...base,
      id: 'held',
      title: 'Picks the lock',
      state: 'guarded',
      guard: { file: 'lock.py', line: 1, text: 'check()' },
      proof: [{ kind: 'attacked', file: 'lock.py' }],
    },
  ],
});
const read = (text, files) => readThreats(text, treeOf(files));
const TEXT = confirmedText(DRAFT, { digest: read(DRAFT).digest, at: '2026-12-01' });
const run = (act, id, over = {}, text = TEXT) =>
  actedText(text, { act, id, digest: read(text).digest, at: '2026-12-27', tree: treeOf(), ...over });
const named = (text, id, files) => read(text, files).threats.find((one) => one.id === id);

test('accepting a risk keeps the reason and the day, and Reopen undoes it', () => {
  const accepted = run('accept', 'open-one', { reason: '  Only a\n toy. ' });
  const one = named(accepted, 'open-one');
  assert.deepEqual([one.state, one.accepted, one.acceptedAt], ['accepted', 'Only a toy.', '2026-12-27']);
  assert.equal(run('reopen', 'open-one', {}, accepted), TEXT);
});

test('what the owner does to a confirmed model leaves it confirmed, and a draft stays a draft', () => {
  assert.equal(read(run('accept', 'open-one', { reason: 'A toy.' })).state, 'confirmed');
  assert.equal(read(run('check', 'held')).state, 'confirmed');
  assert.equal(read(run('check', 'held', {}, DRAFT)).state, 'draft');
});

test('the check of the owner holds until the guard file changes, and an attack written by hand counts as a test', () => {
  const checked = run('check', 'held');
  const proofOf = (files) => named(checked, 'held', files).proof.find((one) => one.kind === 'verified');
  assert.deepEqual([proofOf().at, proofOf().dropped, proofOf().line], ['2026-12-27', false, 1]);
  assert.equal(proofOf({ ...FILES, 'lock.py': 'check()\r\n' }).dropped, false);
  const changed = { ...FILES, 'lock.py': 'check()\npass\n' };
  assert.equal(proofOf(changed).dropped, true);
  assert.deepEqual(read(checked, changed).problems, []);
  assert.equal(read(checked, changed).state, 'confirmed');
  const again = run('check', 'held', { tree: treeOf(changed) }, checked);
  const marks = named(again, 'held', changed).proof;
  assert.deepEqual(
    marks.map((one) => [one.kind, one.dropped ?? false]),
    [
      ['tested', false],
      ['verified', false],
    ],
  );
  assert.equal(run('uncheck', 'held', {}, checked), TEXT);
});

test('an act that makes no sense is refused in words', () => {
  assert.throws(() => run('accept', 'open-one', { reason: ' ' }), /in one sentence/u);
  assert.throws(() => run('accept', 'open-one', { reason: 'x'.repeat(301) }), /at most 300/u);
  assert.throws(() => run('reopen', 'open-one'), /not accepted/u);
  assert.throws(() => run('check', 'open-one'), /no guard/u);
  assert.throws(() => run('check', 'held', { tree: treeOf({}) }), /no guard/u);
  assert.throws(() => run('check', 'nobody'), /no such threat/u);
  assert.throws(() => run('check', 'held', { digest: 'old' }), /changed since you read it/u);
  assert.throws(() => actedText('{', { act: 'check', id: 'held', digest: 'x' }), /Mend it first/u);
  assert.deepEqual(['check', 'confirm', 'toString'].map(isAct), [true, false, false]);
});

test('the owner says what an attacker already has, and the model stays confirmed', () => {
  const said = run('holds', 'open-one', { reason: ' a login\n of their own ' });
  assert.equal(JSON.parse(said).actors[0].holds, 'a login of their own');
  assert.equal(read(said).state, 'confirmed');
  for (const reason of ['', 'access', null, 'a '.repeat(200)]) {
    assert.throws(() => run('holds', 'open-one', { reason }), { status: 400 });
  }
  assert.throws(() => run('holds', 'gone', { reason: 'a login' }), { status: 404 });
});
