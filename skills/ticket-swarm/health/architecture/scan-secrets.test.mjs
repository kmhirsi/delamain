import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesNow, placedLeaks, readLeaks, secretsCall } from './scan-secrets.mjs';

const COMMIT = 'a'.repeat(40);
const SAID = '1:49AM INF 3 commits scanned.\n1:49AM WRN leaks found: 1\n';
const VALUE = ['not', 'a', 'real', 'value', '4711'].join('-');
const FOUND = {
  RuleID: 'some-token',
  Description: `Uncovered ${VALUE}`,
  StartLine: 3,
  Match: `TOKEN=${VALUE}`,
  Secret: VALUE,
  File: 'src/mail.py',
  Commit: COMMIT,
  Author: 'T',
  Email: 'a@b.c',
  Message: `use ${VALUE}`,
  Fingerprint: `${COMMIT}:src/mail.py:some-token:3`,
};
const ran = (over) => ({ code: 77, timedOut: false, out: JSON.stringify([FOUND]), err: SAID, ...over });
const none = (over) => readLeaks(ran({ code: 0, out: '[]', err: '1:49AM INF 3 commits scanned.', ...over })).problem;

test('gitleaks is always asked to hide the values', () => {
  assert.ok(secretsCall().includes('--redact'));
  assert.equal(secretsCall()[0], 'git');
});

test('only the rule, the file, the line and the commit are kept, even from an answer with the value in it', () => {
  const answer = readLeaks(ran());
  assert.deepEqual(answer, {
    problem: null,
    leaks: [{ rule: 'some-token', file: 'src/mail.py', line: 3, commit: COMMIT }],
  });
  assert.ok(!JSON.stringify(answer).includes(VALUE));
});

test('what gitleaks says when it fails is never repeated', () => {
  const { problem } = readLeaks(ran({ code: 1, out: '', err: `FTL cannot read ${VALUE}` }));
  assert.equal(problem, 'It stopped with error 1.');
});

test('nothing found counts only when commits were read without trouble', () => {
  assert.equal(none(), null);
  assert.match(none({ err: 'ERR [git] fatal: not a git repository\nINF 0 commits scanned.' }), /no commit/u);
  assert.match(none({ err: '1:49AM INF 0 commits scanned.' }), /no commit/u);
  assert.match(none({ err: '' }), /no commit/u);
  assert.match(none({ err: 'ERR failed to scan\nINF 3 commits scanned.' }), /not read every commit/u);
  assert.match(none({ out: 'oops' }), /could not be read/u);
  assert.match(none({ code: 77 }), /could not be read/u);
  assert.match(none({ code: 126 }), /error 126/u);
  assert.match(none({ code: 1, err: 'FTL unable to load gitleaks config' }), /settings/u);
  assert.match(none({ timedOut: true, code: -1 }), /too long/u);
});

test('a leak is placed on the line it has now, or said to be in an old commit', () => {
  const blame = `${COMMIT} 2 10 3\nauthor T\nfilename src/mail.py\n${'b'.repeat(40)} 1 1 9\n`;
  const leaks = [
    { rule: 'r', file: 'src/mail.py', line: 3, commit: COMMIT },
    { rule: 'r', file: 'src/mail.py', line: 9, commit: COMMIT },
    { rule: 'r', file: 'gone.env', line: 1, commit: COMMIT },
  ];
  const { leaks: rows, more } = placedLeaks(leaks, new Map([['src/mail.py', linesNow(blame)]]));
  assert.equal(more, 0);
  assert.deepEqual(
    rows.map(({ file, line, now }) => [file, line, now]),
    [
      ['src/mail.py', 11, true],
      ['gone.env', 1, false],
      ['src/mail.py', 9, false],
    ],
  );
});
