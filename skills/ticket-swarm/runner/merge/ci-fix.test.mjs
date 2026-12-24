import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CI_LOOPS, fixCi, logTail } from './ci-fix.mjs';
import { readLanding } from './landing.mjs';

const PARENT = 45;
const FAILED = [{ name: 'test (ubuntu)', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/11/job/22' }];

function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'ci-fix-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const issues = [];
  const calls = [];
  const tracker = {
    findIssue: (text) => issues.find((i) => i.body.includes(text))?.n ?? null,
    createIssue: (issue) => issues.push({ ...issue, n: 100 + issues.length }) + 99,
    addSubIssue: (parent, n) => calls.push(['sub', parent, n]),
    setPlanned: (n, model) => calls.push(['planned', n, model]),
    setStatus: (n, status) => calls.push(['status', n, status]),
  };
  const reads = [];
  const read = (args) => {
    reads.push(args);
    return 'test (ubuntu)\tRun npm test\t2026-01-01T00:00:00.000Z not ok 3 - adds';
  };
  const fix = (head, failed = FAILED) =>
    fixCi({ cfg: { root, repo: 'o/r' }, parent: PARENT, head, failed }, { tracker, read });
  return { root, issues, calls, reads, fix };
}

void test('failed checks become one ready child ticket with the end of their log', (t) => {
  const s = setup(t);
  const n = s.fix('aaaa1111');
  assert.equal(n, 100);
  const [{ title, body, labels }] = s.issues;
  assert.match(title, /CI fails: test \(ubuntu\)/u);
  assert.match(body, /not ok 3 - adds/u);
  assert.doesNotMatch(body, /2026-01-01T/u);
  assert.match(body, /- \[ \] The check "test \(ubuntu\)" passes/u);
  assert.deepEqual(labels, ['ci-fix']);
  assert.deepEqual(s.reads, [['run', 'view', '--repo', 'o/r', '--job', '22', '--log-failed']]);
  assert.deepEqual(s.calls, [
    ['sub', PARENT, n],
    ['planned', n, 'Tier 2'],
    ['status', n, 'Ready'],
  ]);
});

void test('the same head gives the same ticket, and a check with no job link has no log', (t) => {
  const s = setup(t);
  const failed = [{ name: 'external', bucket: 'fail' }];
  assert.equal(s.fix('aaaa1111', failed), s.fix('aaaa1111', failed));
  assert.equal(s.issues.length, 1);
  assert.deepEqual(s.reads, []);
});

void test('after two fixed heads that fail again, no further ticket is opened', (t) => {
  const s = setup(t);
  for (let i = 0; i < CI_LOOPS; i++) {
    assert.ok(s.fix(`head${i}`));
  }
  assert.equal(s.fix('one-too-many'), null);
  assert.deepEqual(readLanding(s.root, PARENT).ciLoops, ['head0', 'head1']);
});

void test('logTail keeps the last lines only', () => {
  const text = Array.from({ length: 200 }, (_, i) => `job\tstep\tline ${i}`).join('\n');
  const lines = logTail(text).split('\n');
  assert.equal(lines.length, 60);
  assert.equal(lines.at(-1), 'line 199');
});
