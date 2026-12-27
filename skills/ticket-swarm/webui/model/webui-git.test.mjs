import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dataSource, hasOrigin } from './webui-git.mjs';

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

void test('the merged branches are those of the origin whose head is on the default branch', async (t) => {
  const { root, git } = localRepo(t);
  const origin = realpathSync(mkdtempSync(path.join(tmpdir(), 'webui-origin-')));
  t.after(() => rmSync(origin, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  execFileSync('git', ['init', '-q', '--bare', origin], { stdio: 'ignore' });
  git('branch', '-M', 'main');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', 'origin', 'main', 'main:refs/heads/landed');
  git('checkout', '-qb', 'open');
  git('commit', '-q', '--allow-empty', '-m', 'more');
  git('push', '-q', 'origin', 'open');
  git('checkout', '-q', 'main');
  const source = await dataSource(root);
  assert.deepEqual(await source.branches(), [{ name: 'landed', remote: true }]);
  await source.close?.();
});

void test('reading the branches of an origin that wants a sign-in opens no sign-in window', async (t) => {
  const server = createServer((_, res) => res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' }).end());
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  const { root, git } = localRepo(t);
  const asked = path.join(root, '.git', 'asked');
  git('remote', 'add', 'origin', `http://127.0.0.1:${server.address().port}/acme/shop.git`);
  git('config', '--add', 'credential.helper', '');
  git('config', '--add', 'credential.helper', '!f() { echo "$GCM_INTERACTIVE" >> .git/asked; }; f');
  const source = await dataSource(root);
  await assert.rejects(source.branches(), /git failed/u);
  await source.close?.();
  assert.deepEqual([...new Set(readFileSync(asked, 'utf8').trim().split(/\r?\n/u))], ['never']);
});
