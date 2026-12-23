import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptIn, acceptedText, readAccepted, refOf, reopenIn, splitAccepted } from './architecture-accepted.mjs';

const AT = '2026-12-23';
const files = [
  { path: 'web/one.mjs', part: 'Web' },
  { path: 'web/two.mjs', part: 'Web' },
  { path: 'home/three.mjs', part: 'Home' },
  { path: 'run/rubric.mjs', part: 'Run' },
];
const rule = (...from) => ({
  id: 'rule:**->Run',
  kind: 'rule',
  title: '** must not use Run',
  text: `** must not use Run (ADR-0002: one way): ${from.map((file) => `${file} imports run/rubric.mjs`).join(', ')}.`,
  measure: `${from.length} imports`,
  weight: from.length,
  pairs: from.map((file) => [file, 'run/rubric.mjs']),
  files: [...from, 'run/rubric.mjs'],
  parts: ['Web', 'Home'],
  place: 'Web',
});
const unused = (...names) => ({ id: 'unused:Web', kind: 'unused', names, weight: names.length });
const relies = (weight) => ({ id: 'relies:Web', kind: 'relies', weight });
const accepted = (finding, more = {}) => acceptIn([], finding, { reason: 'It is a table.', at: AT, ...more });
const split = (finding, entries) => splitAccepted([finding], entries, files);

test('an accepted rule break holds its imports, and a new one shows again, alone', () => {
  const entries = accepted(rule('web/one.mjs', 'web/two.mjs'));
  assert.deepEqual(split(rule('web/one.mjs', 'web/two.mjs'), entries).open, []);
  const { open, accepted: held } = split(rule('web/one.mjs', 'web/two.mjs', 'home/three.mjs'), entries);
  assert.equal(open.length, 1);
  assert.deepEqual(open[0].pairs, [['home/three.mjs', 'run/rubric.mjs']]);
  assert.equal(open[0].text, '** must not use Run (ADR-0002: one way): home/three.mjs imports run/rubric.mjs.');
  assert.deepEqual([open[0].measure, open[0].parts, open[0].place], ['1 import', ['Home'], 'Home']);
  assert.deepEqual(held[0].accepted, { reason: 'It is a table.', at: AT });
  assert.equal(held[0].pairs.length, 2);
});

test('a rule break is accepted for some of its files, each time with its own reason', () => {
  const whole = rule('web/one.mjs', 'web/two.mjs', 'home/three.mjs');
  const first = accepted(whole, { only: ['one.mjs'] });
  assert.equal(split(whole, first).open[0].pairs.length, 2);
  const both = acceptIn(first, whole, { reason: 'Later.', at: AT, only: ['home/three.mjs'] });
  const { open, accepted: held } = split(whole, both);
  assert.deepEqual(open[0].pairs, [['web/two.mjs', 'run/rubric.mjs']]);
  assert.deepEqual(
    held.map((one) => one.accepted.reason),
    ['It is a table.', 'Later.'],
  );
  assert.equal(split(whole, reopenIn(both, whole.id, { only: ['one.mjs'] })).open[0].pairs.length, 2);
  assert.throws(() => accepted(whole, { only: ['none.mjs'] }), /No import/u);
  assert.throws(() => accepted(relies(3), { only: ['one.mjs'] }), /accepted whole/u);
});

test('a finding comes back when it has a name more or is larger, and says it was accepted', () => {
  const names = accepted(unused('a', 'b'));
  assert.deepEqual(split(unused('a'), names).open, []);
  assert.deepEqual(split(unused('a', 'c'), names).open[0].was, { reason: 'It is a table.', at: AT });
  const size = accepted(relies(4));
  assert.deepEqual(split(relies(4), size).open, []);
  assert.equal(split(relies(5), size).open.length, 1);
  assert.deepEqual(split({ id: 'cycle:A', kind: 'cycle', weight: 9 }, [{ id: 'cycle:A', reason: 'x' }]).open, []);
});

test('accepting again takes the place of the entry, and reopening takes it out', () => {
  const again = acceptIn(accepted(relies(4)), relies(6), { reason: ' Still\n fine. ', at: AT });
  assert.deepEqual(again, [{ id: 'relies:Web', reason: 'Still fine.', at: AT, most: 6 }]);
  assert.deepEqual(reopenIn(again, 'relies:Web'), []);
  assert.throws(() => reopenIn([], 'relies:Web'), /not accepted/u);
  assert.throws(() => accepted(relies(4), { reason: ' ' }), /Give the reason/u);
});

const grade = (kind) => ({ kind, lens: 'quality', places: ['a.mjs'], title: 'a.mjs', measure: '3 issues' });

test('a finding with no id gets one that lasts: its file for the quality of the code, its title for a story', () => {
  assert.equal(refOf(grade('fix-first')), 'needs-work:a.mjs');
  assert.equal(refOf(grade('needs-work')), 'needs-work:a.mjs');
  assert.equal(refOf(grade('thin-module')), 'thin-module:a.mjs');
  assert.equal(refOf({ kind: 'story-no-path', title: 'Save', measure: 'no steps' }), 'story-no-path:Save:no steps');
  assert.equal(refOf({ kind: 'gone-from-map', title: 'x', measure: '2 files' }), 'gone-from-map');
});

test('the list of the repo is read back as it was written, and one that is broken accepts nothing and says so', () => {
  const entries = accepted(relies(4));
  assert.deepEqual(readAccepted(acceptedText(entries)), { entries, note: null });
  assert.deepEqual(readAccepted(null), { entries: [], note: null });
  for (const text of ['{', '{}', '[{"id":"x"}]']) {
    assert.match(readAccepted(text).note, /cannot be read/u);
  }
});
