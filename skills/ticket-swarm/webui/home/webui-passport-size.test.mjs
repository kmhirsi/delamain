import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { foldOf, githubOf, historyOf, linesOf, moreOf } from './webui-passport-size.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const noGh = async () => null;

void test('a line is code, a comment or blank, and a trailing comment stays code', () => {
  assert.deepEqual(linesOf('// a\n/* b\n   c */\nx = 1; // d\n\n  y();\n'), { code: 2, comments: 3 });
  assert.deepEqual(linesOf('# a\nx = 1\n', { line: ['#'], open: null, close: null }), { code: 1, comments: 1 });
  assert.deepEqual(linesOf('<!-- a -->\n<p>b</p>\n', { line: [], open: '<!--', close: '-->' }), {
    code: 1,
    comments: 1,
  });
});

void test('the history buckets commits from the first day to today and counts each person once by email', () => {
  const log = [
    '2026-12-01\tAda\tada@example.com',
    '2026-12-01\tAda\tADA@example.com',
    '2026-12-05\tBob\t42+bob@users.noreply.github.com',
    'junk',
  ].join('\n');

  const { history, people } = historyOf(log, { today: '2026-12-10' });

  assert.equal(history.commits, 3);
  assert.equal(history.first, '2026-12-01');
  assert.equal(history.last, '2026-12-05');
  assert.equal(history.buckets.length, 10);
  assert.equal(history.buckets[0], 2);
  assert.equal(history.buckets[4], 1);
  assert.deepEqual(
    people.list.map((one) => [one.name, one.commits, one.login]),
    [
      ['Ada', 2, null],
      ['Bob', 1, 'bob'],
    ],
  );
  assert.deepEqual(historyOf(''), { history: null, people: { list: [], total: 0 } });
});

void test('a person with no login folds into the same name that has one', () => {
  const folded = foldOf([
    { name: 'Ada', login: 'ada', commits: 5, last: '2026-12-02' },
    { name: 'ada', login: null, commits: 2, last: '2026-12-03' },
    { name: 'Bob', login: null, commits: 1, last: '2026-12-01' },
  ]);

  assert.deepEqual(
    folded.map((one) => [one.name, one.commits, one.last]),
    [
      ['Ada', 7, '2026-12-03'],
      ['Bob', 1, '2026-12-01'],
    ],
  );
});

void test('only a GitHub origin names a GitHub repo', () => {
  assert.equal(githubOf('git@github.com:kmhirsi/delamain.git'), 'kmhirsi/delamain');
  assert.equal(githubOf('https://github.com/a/b\n'), 'a/b');
  assert.equal(githubOf('https://gitlab.com/a/b'), null);
  assert.equal(githubOf(null), null);
});

void test('the size counts code and comments per language and the files that are not code, and no email leaves', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-size-'));
  removeLater(t, root);
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src', 'a.mjs'), '// hi\nexport const a = 1;\n');
  writeFileSync(path.join(root, 'b.py'), '# hi\nx = 1\ny = 2\n');
  writeFileSync(path.join(root, 'README.md'), '# R\n');
  writeFileSync(path.join(root, 'package.json'), '{}\n');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-qm', 'one');
  const more = await moreOf(root, { gh: noGh });

  assert.equal(more.size.files, 4);
  assert.equal(more.size.code, 3);
  assert.equal(more.size.comments, 2);
  assert.deepEqual(
    more.size.languages.map((one) => [one.name, one.files, one.code, one.comments]),
    [
      ['Python', 1, 2, 1],
      ['JavaScript', 1, 1, 1],
    ],
  );
  assert.deepEqual(more.size.notCode, [
    { name: 'Markdown', files: 1 },
    { name: 'JSON', files: 1 },
  ]);
  assert.equal(more.history.commits, 1);
  assert.deepEqual(more.people.list, [{ name: 'Ada', login: null, commits: 1, last: more.history.last }]);
  assert.doesNotMatch(JSON.stringify(more), /example\.com/u);
});
