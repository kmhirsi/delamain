// The background `git fetch` of the Web UI: the fetch itself, its cache and what the server shows.
// The slow tests; the fast ones are in webui-fetch.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as webuiGit from './webui-git.mjs';
import { startServer } from './webui-server.mjs';
for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GIT_SSH_COMMAND', 'GIT_SSH']) {
  Reflect.deleteProperty(process.env, key);
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });

/** Windows holds a folder while a child process runs in it. A folder left in temp is no failure. */
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-fetch-'));
  t.after(async () => {
    try {
      await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
        throw error;
      }
    }
  });
  return dir;
}

function identify(cwd) {
  git(cwd, 'config', 'user.name', 'T');
  git(cwd, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(cwd, 'config', 'commit.gpgsign', 'false');
}

function commitFile(cwd, file) {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '--no-verify', '-m', file);
}

/**
 * A bare `origin`, the checkout `root` of the Web UI and a second checkout `other` that stands for GitHub.
 * `root` has the local branch `fix/a`, pushed but not merged.
 */
function repos(t) {
  const top = tempDir(t);
  const origin = path.join(top, 'origin.git');
  const root = path.join(top, 'repo');
  const other = path.join(top, 'other');
  git(top, 'init', '-q', '--bare', '-b', 'main', origin);
  git(top, 'clone', '-q', origin, root);
  identify(root);
  git(root, 'checkout', '-q', '-b', 'main');
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '.gitignore');
  commitFile(root, 'start.txt');
  git(root, 'push', '-q', 'origin', 'main');
  git(root, 'remote', 'set-head', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'fix/a');
  commitFile(root, 'a.txt');
  git(root, 'push', '-q', 'origin', 'fix/a', 'fix/a:gone');
  git(root, 'fetch', '-q', 'origin');
  git(root, 'checkout', '-q', 'main');
  git(top, 'clone', '-q', origin, other);
  identify(other);
  return { top, origin, root, other };
}

/** Merges `fix/a` into `main` on the origin and deletes the branch `gone` there. */
function mergeOnOrigin({ other }) {
  git(other, 'merge', '-q', '--no-ff', '--no-verify', '-m', 'merge fix/a', 'origin/fix/a');
  git(other, 'push', '-q', 'origin', 'main');
  git(other, 'push', '-q', 'origin', '--delete', 'gone');
}

void test('the live fetch updates and prunes origin refs and changes nothing local', async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  writeFileSync(path.join(r.root, 'start.txt'), 'uncommitted\n');
  writeFileSync(path.join(r.root, 'new.txt'), 'new\n');
  const local = () => [
    git(r.root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'),
    git(r.root, 'symbolic-ref', 'HEAD'),
    git(r.root, 'status', '--porcelain', '--untracked-files=all', '--no-ahead-behind')
      .split('\n')
      .filter(Boolean)
      .join('\n'),
    readFileSync(path.join(r.root, 'start.txt'), 'utf8'),
  ];
  const before = local();
  const source = await webuiGit.dataSource(r.root);
  await source.fetch();
  assert.equal(git(r.root, 'rev-parse', 'origin/main'), git(r.other, 'rev-parse', 'main'));
  assert.equal(git(r.root, 'for-each-ref', 'refs/remotes/origin/gone'), '', 'a deleted branch is pruned');
  assert.deepEqual(local(), before);
});

void test('the live fetch does nothing without an origin remote', async (t) => {
  const root = tempDir(t);
  git(root, 'init', '-q', '-b', 'main');
  identify(root);
  commitFile(root, 'start.txt');
  const source = await webuiGit.dataSource(root);
  assert.equal(typeof source.fetch, 'function');
  await source.fetch();
});

void test('the live fetch rejects when the origin cannot be reached', async (t) => {
  const r = repos(t);
  git(r.root, 'remote', 'set-url', 'origin', path.join(r.top, 'missing.git'));
  const source = await webuiGit.dataSource(r.root);
  await assert.rejects(source.fetch());
});

/** A link to the folder `target`. A junction needs no admin rights on Windows; other systems ignore the type. */
function linkTo(t, target) {
  const link = path.join(tempDir(t), 'link');
  symlinkSync(target, link, 'junction');
  return link;
}

void test('a checkout reached through a link is read live', async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  const source = await webuiGit.dataSource(linkTo(t, r.root));
  assert.equal(typeof source.fetch, 'function');
  await source.fetch();
  assert.equal(git(r.root, 'rev-parse', 'origin/main'), git(r.other, 'rev-parse', 'main'));
  const branches = await source.branches();
  assert.ok(
    branches.some((branch) => branch.name === 'fix/a'),
    JSON.stringify(branches),
  );
});

void test('a folder inside a checkout that is not its top has no fetch, direct or through a link', async (t) => {
  const r = repos(t);
  const sub = path.join(r.root, 'sub');
  mkdirSync(sub);
  for await (const root of [sub, path.join(linkTo(t, r.root), 'sub'), linkTo(t, sub)]) {
    const source = await webuiGit.dataSource(root);
    assert.equal(source.fetch, undefined, root);
  }
});

const noSpawn = () => {
  throw new Error('no process in this test');
};
const noExec = async () => ({ code: 0, out: '' });

/** A running server of `root` that starts no agent. Returns its URL with no final slash. */
async function webui(t, root) {
  const options = { exec: noExec, spawn: noSpawn, kill: () => {}, home: tempDir(t) };
  const server = await startServer({ root, port: 0, ...options });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

/** The first model of the event stream that passes `ok`, within `ms`. */
async function modelWhere(url, ok, ms) {
  const response = await fetch(`${url}/events`, { signal: AbortSignal.timeout(ms) });
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data: '))) {
        last = JSON.parse(block.slice('data: '.length));
        if (ok(last)) {
          return last;
        }
      }
    }
  } catch (error) {
    const seen = JSON.stringify({ originError: last?.webui.originError, warnings: last?.warnings });
    assert.fail(`no matching model (${error.name}): ${seen}`);
  }
  return assert.fail('the event stream ended');
}

const showsMerged = (m) => m.warnings.some((w) => /^Merged branches left behind.*\bfix\/a\b/u.test(w.text));

void test('the server shows a branch merged on origin with no manual fetch', { timeout: 90e3 }, async (t) => {
  const r = repos(t);
  mergeOnOrigin(r);
  const url = await webui(t, r.root);
  const model = await modelWhere(url, showsMerged, 40e3);
  assert.equal(model.webui.originError, null);
});

void test('the server warns when the fetch fails', { timeout: 90e3 }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = repos(t);
  git(r.root, 'remote', 'set-url', 'origin', path.join(r.top, 'missing.git'));
  const url = await webui(t, r.root);
  const model = await modelWhere(url, (m) => typeof m.webui.originError === 'string', 40e3);
  assert.notEqual(model.webui.originError, '');
});
