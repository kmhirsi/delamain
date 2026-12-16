import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dismissFlaky, fileFlakyIssues, flakyFile, flakyIssue, openFlaky, readFlaky, recordFlaky } from './flaky.mjs';
import { flakyIssueCreator } from '../commands/manual.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-flaky-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

const hit = (root, over = {}) =>
  recordFlaky(root, {
    files: ['lib/a.test.mjs'],
    ticket: 7,
    key: 'p1',
    cmd: 'npm test',
    output: '✖ it works',
    now: new Date('2026-12-01T10:00:00Z'),
    ...over,
  });

void test('a flaky file is recorded once, and later hits add to it', (t) => {
  const root = repo(t);
  hit(root);
  hit(root, { ticket: 8, key: 'p2', output: '✖ it works again', now: new Date('2026-12-02T10:00:00Z') });
  hit(root, { ticket: 8, key: 'p2', now: new Date('2026-12-03T10:00:00Z') });
  const f = readFlaky(root)['lib/a.test.mjs'];
  assert.equal(f.hits, 3);
  assert.deepEqual(f.tickets, [7, 8]);
  assert.deepEqual(f.runs, ['p1', 'p2']);
  assert.equal(f.first, '2026-12-01T10:00:00.000Z');
  assert.equal(f.last, '2026-12-03T10:00:00.000Z');
});

void test('no record reads as none; a record that cannot be parsed is an error, not none', (t) => {
  const root = repo(t);
  assert.deepEqual(readFlaky(root), {});
  mkdirSync(path.dirname(flakyFile(root)), { recursive: true });
  writeFileSync(flakyFile(root), '{ not json');
  assert.throws(() => readFlaky(root), /could not be read/u);
});

void test('a dismissed file leaves the open list until it is flaky again', (t) => {
  const root = repo(t);
  hit(root);
  assert.equal(openFlaky(readFlaky(root)).length, 1);
  dismissFlaky(root);
  assert.deepEqual(openFlaky(readFlaky(root)), []);
  hit(root);
  assert.deepEqual(
    openFlaky(readFlaky(root)).map((f) => f.file),
    ['lib/a.test.mjs'],
  );
});

void test('filing opens one needs-triage issue per open file, with its output, and closes it in the list', (t) => {
  const root = repo(t);
  hit(root);
  hit(root, { files: ['lib/b.test.mjs'] });
  const asked = [];
  const opened = fileFlakyIssues(root, (issue) => asked.push(issue) + 40);
  assert.deepEqual(
    opened.map((o) => o.issue),
    [41, 42],
  );
  assert.ok(asked.every((issue) => issue.labels.includes('needs-triage')));
  assert.match(asked[0].title, /^Flaky test: lib\/[ab]\.test\.mjs$/u);
  assert.match(asked[0].body, /✖ it works/u);
  assert.match(asked[0].body, /#7/u);
  assert.deepEqual(openFlaky(readFlaky(root)), []);
  hit(root);
  assert.deepEqual(openFlaky(readFlaky(root)), [], 'a file with an issue is not listed again');
  assert.equal(readFlaky(root)['lib/a.test.mjs'].hits, 2, 'its hits still count');
});

void test('the issue names the gate, the runs and the hits', () => {
  const { body } = flakyIssue({
    file: 'x.test.mjs',
    hits: 2,
    first: 'a',
    last: 'b',
    tickets: [3],
    runs: ['p9'],
    cmd: 'npm test',
    output: '',
  });
  assert.match(body, /`npm test`/u);
  assert.match(body, /p9/u);
  assert.match(body, /Hits: 2/u);
  assert.match(body, /\(no output\)/u);
});

void test('the flaky command files each issue with gh under the needs-triage label and reads the number from the URL', () => {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return args[0] === 'issue' ? 'https://github.com/o/r/issues/57\n' : '';
  };
  const create = flakyIssueCreator({ repo: 'o/r' }, run);
  assert.equal(create({ title: 'Flaky test: a', body: 'b', labels: ['needs-triage'] }), 57);
  assert.deepEqual(calls[0], ['label', 'create', 'needs-triage', '--repo', 'o/r', '--force']);
  assert.deepEqual(calls[1], [
    'issue',
    'create',
    '--repo',
    'o/r',
    '--title',
    'Flaky test: a',
    '--body',
    'b',
    '--label',
    'needs-triage',
  ]);
});
