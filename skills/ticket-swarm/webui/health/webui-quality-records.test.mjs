import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { qualityRecords } from './webui-quality.mjs';

test('an older line with no architecture counts still reads beside a newer one', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'qrec-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const old = {
    sha: 'a1',
    at: '2026-01-01T00:00:00Z',
    grade: 'B',
    ratio: 0.8,
    coverageGrade: 'A',
    files: [],
    note: '',
  };
  const next = {
    ...old,
    sha: 'b2',
    architecture: {
      issues: 1,
      ruleBreaks: 0,
      cycles: 0,
      around: 0,
      noInterface: 0,
      noPath: 0,
      hiddenPairs: 1,
      thin: 0,
    },
  };
  writeFileSync(
    path.join(root, '.claude', 'swarm', 'quality.jsonl'),
    `${JSON.stringify(old)}\n${JSON.stringify(next)}\n`,
  );
  const records = qualityRecords(root);
  assert.deepEqual(
    records.map((one) => one.sha),
    ['a1', 'b2'],
  );
  assert.equal(records[0].grade, 'B');
});

test('a file that cannot be read gives no records, and no error', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'qrec-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm', 'quality.jsonl'), { recursive: true });
  assert.deepEqual(qualityRecords(root), []);
});
