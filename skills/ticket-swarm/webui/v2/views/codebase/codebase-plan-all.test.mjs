import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSets, sidesOf } from './codebase-plan-all.mjs';

const one = (lens, title, severity = 'warning') => ({ lens, id: `cycle:${title}`, kind: 'cycle', severity, title });
const STRUCTURE = [one('structure', 'A'), one('structure', 'B'), one('structure', 'Pair', 'info')];
const SECURITY = [one('security', 'Port'), one('security', 'Library', 'info')];
const QUALITY = [one('quality', 'Thin', 'info'), one('quality', 'Unused', 'info')];
const snapshotOf = (...findings) => ({ parts: [], files: [], findings: findings.flat() });
const namesOf = (findings) => findings.map((finding) => finding.title).toSorted();
const setsOf = (snapshot, lens, found, query) =>
  planSets(sidesOf(snapshot, { place: null, lens, found }), { found, query });

void test('one plan takes the problems of every lens, whichever lens is open, and leaves the hints out', () => {
  const snapshot = snapshotOf(STRUCTURE, SECURITY, QUALITY);
  for (const [lens, found] of [
    ['structure', STRUCTURE],
    ['security', SECURITY],
    ['quality', QUALITY],
  ]) {
    assert.deepEqual(namesOf(setsOf(snapshot, lens, found).all), ['A', 'B', 'Port'], lens);
  }
});

void test('each lens can still be planned alone, and the open one offers its hints when it has nothing else', () => {
  const snapshot = snapshotOf(STRUCTURE, SECURITY, QUALITY);
  const sidesAt = (lens, found) => setsOf(snapshot, lens, found).sides.map((side) => [side.name, side.findings.length]);
  assert.deepEqual(sidesAt('structure', STRUCTURE), [
    ['Structure', 2],
    ['Security', 1],
  ]);
  assert.deepEqual(sidesAt('quality', QUALITY), [
    ['Structure', 2],
    ['Security', 1],
    ['Code quality', 2],
  ]);
});

void test('with one lens to plan there is no second choice, and hints are planned when nothing else is left', () => {
  assert.deepEqual(setsOf(snapshotOf(STRUCTURE), 'structure', STRUCTURE).sides, []);
  const hints = setsOf(snapshotOf(QUALITY), 'quality', QUALITY);
  assert.deepEqual([namesOf(hints.all), hints.sides], [['Thin', 'Unused'], []]);
});

void test('a filter plans what the list shows, and nothing of another lens', () => {
  const sets = setsOf(snapshotOf(STRUCTURE, SECURITY), 'structure', STRUCTURE, 'b');
  assert.deepEqual([namesOf(sets.all), sets.sides], [['B'], []]);
});
