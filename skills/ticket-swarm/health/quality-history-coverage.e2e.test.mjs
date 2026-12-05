// The coverage of the quality record: Git and jscpd run for real on a fixture repo; the coverage run is faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordOf, fileOf, percent, source, filled } from '../fixtures/quality-history-harness.mjs';

test('coverage maps to each file, with the grade at each band edge', async (t) => {
  const edges = [
    [90, 'A'],
    [89.99, 'B'],
    [80, 'B'],
    [79.99, 'C'],
    [70, 'C'],
    [69.99, 'D'],
    [60, 'D'],
    [59.99, 'F'],
  ].map(([value, grade], i) => ({ name: `src/deep/f${i}.js`, value, grade }));
  const files = Object.fromEntries(edges.map((e, i) => [e.name, `export const v${i} = ${i};\n`]));
  const covered = Object.fromEntries(edges.map((e) => [e.name, e.value]));
  const { record } = await recordOf(t, files, { covered });
  for (const { name, value, grade } of edges) {
    const row = fileOf(record, name);
    assert.ok(Math.abs(percent(row.coverage) - value) < 0.001, `${name}: coverage ${row.coverage}, not ${value} %`);
    assert.equal(row.coverageGrade, grade, `${name} at ${value} %`);
  }
});

test('the repo coverage grade is covered lines over relevant lines, not a mean of the files', async (t) => {
  // 855 of 1000 lines: B. The mean of the two files is 47.5 %: F.
  const covered = {
    'src/big.js': { percent: 95, lines: 900 },
    'src/small.js': { percent: 0, lines: 100 },
  };
  const files = { 'src/big.js': filled('big', 900), 'src/small.js': filled('small', 100) };
  const { record } = await recordOf(t, files, { covered });
  assert.equal(record.coverageGrade, 'B');
});

test('another test runner gives null coverage and a note, with no coverage run', async (t) => {
  const { world, record } = await recordOf(t, { 'src/a.js': source(1) }, {}, 'vitest run');
  assert.deepEqual(world.runs, []);
  assert.equal(record.coverageGrade, null);
  assert.equal(fileOf(record, 'src/a.js').coverage, null);
  assert.match(String(record.note), /coverage|node --test/iu);
  assert.match(record.grade, /^[A-F]$/u);
});
