// A repo with no remote has no GitHub to ask: the reads of git and GitHub end with an empty answer, not an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dataSource, hasOrigin } from './webui-git.mjs';

/** A git repo with one commit and no remote. */
function localRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'webui-git-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      {
        stdio: 'ignore',
      },
    );
  git('init', '-q');
  writeFileSync(path.join(root, 'README.md'), 'A thing.\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return { root, git };
}

void test('a repo with no origin says so, and one with an origin says so', (t) => {
  const { root, git } = localRepo(t);
  return hasOrigin(root).then(async (none) => {
    assert.equal(none, false);
    git('remote', 'add', 'origin', 'https://example.invalid/o/r.git');
    assert.equal(await hasOrigin(root), true);
  });
});

void test('a repo with no origin has no closed issues, no merged branches and nothing to fetch, and no error', async (t) => {
  const { root } = localRepo(t);
  const source = await dataSource(root);
  assert.deepEqual(await source.closed(), []);
  assert.deepEqual(await source.branches(), []);
  await source.fetch();
  await source.close?.();
});
