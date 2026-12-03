// The stale worktrees in the Web UI: the real server on a real repository, with a fake `gh`.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, promises, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer } from './webui-server.mjs';

const KEEP = 'keep: unsaved work';

/** A preload that answers `gh` calls with the issue states of FAKE_GH, so no test reaches GitHub. */
const FAKE_GH = `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const original = cp.execFileSync;
const state = (n) => JSON.parse(process.env.FAKE_GH)[n] ?? 'OPEN';
const none = { nodes: [] };
const issue = (n) => ({ number: n, id: 'I' + n, state: state(n), title: 't', body: '', projectItems: none, blockedBy: none, subIssues: none });
cp.execFileSync = function (cmd, args, options) {
  if (cmd !== 'gh') return original.call(this, cmd, args, options);
  const known = Object.keys(JSON.parse(process.env.FAKE_GH)).map(Number);
  if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify(known.map((n) => ({ number: n, state: state(n) })));
  if (args[0] === 'issue' && args[1] === 'view') return JSON.stringify({ number: Number(args[2]), state: state(args[2]) });
  const n = Number(args.find((a) => /^n=\\d+$/.test(a))?.slice(2));
  if (n) return JSON.stringify({ data: { repository: { issue: issue(n) } } });
  throw new Error('fake gh: unsupported call ' + args.join(' '));
};
syncBuiltinESMExports();
`;

// cspell:ignore NOSYSTEM
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: path.join(tmpdir(), 'no-such-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: 'pipe' });

function commitFile(cwd, file) {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '--no-verify', '-m', file);
}

/** Windows holds a folder while a child process of the Web UI runs in it. A folder left in temp is no failure. */
async function removeDir(dir) {
  try {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
      throw error;
    }
  }
}

/**
 * A repository with the base `parent/277` and these items: stale are t5-coder (closed, with a linked
 * dependency folder), the branch ticket/8 (closed) and p277-catchup; kept are t6-coder (uncommitted work)
 * and t7-coder (unsaved commit); t9-coder belongs to an open ticket of the live run.
 */
function repo(t) {
  const top = mkdtempSync(path.join(tmpdir(), 'stale-'));
  t.after(async () => removeDir(top));
  const root = path.join(top, 'repo');
  const shared = path.join(top, 'shared');
  mkdirSync(root);
  mkdirSync(shared);
  writeFileSync(path.join(shared, 'keep.txt'), 'shared install\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'T');
  git(root, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(root, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(root, '.gitignore'), 'node_modules\n.claude/\ndocs/\n');
  git(root, 'add', '.gitignore');
  commitFile(root, 'start.txt');
  git(root, 'branch', 'parent/277');
  const tree = (name) => path.join(root, '.claude', 'worktrees', name);
  for (const n of [5, 6, 7, 9]) {
    git(root, 'worktree', 'add', '-q', tree(`t${n}-coder`), '-b', `ticket/${n}-coder`, 'parent/277');
  }
  git(root, 'worktree', 'add', '-q', '--detach', tree('p277-catchup'), 'parent/277');
  git(root, 'branch', 'ticket/8', 'parent/277');
  symlinkSync(shared, path.join(tree('t5-coder'), 'node_modules'), 'junction');
  writeFileSync(path.join(tree('t6-coder'), 'start.txt'), 'changed\n');
  writeFileSync(path.join(tree('t6-coder'), 'new.txt'), 'new\n');
  commitFile(tree('t7-coder'), 't7.txt');
  commitFile(tree('t9-coder'), 't9.txt');
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  const tickets = { 9: { phase: 'work', rounds: 1, failures: 0, cost: 0 } };
  writeFileSync(path.join(swarm, 'p277.json'), JSON.stringify({ key: 'p277', base: 'parent/277', tickets }));
  const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 277' };
  writeFileSync(path.join(swarm, 'p277.alive'), JSON.stringify(beat));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', swarm: { shareDeps: { keys: ['package-lock.json'], dirs: ['node_modules'] } } };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const preload = path.join(top, 'fake-gh.mjs');
  writeFileSync(preload, FAKE_GH);
  const env = {
    ...ENV,
    FAKE_GH: JSON.stringify({ 5: 'CLOSED', 6: 'CLOSED', 7: 'CLOSED', 8: 'CLOSED', 9: 'OPEN' }),
    NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
  };
  return { root, shared, tree, preload, env };
}

/** The first model of the event stream that passes `ok`, within `ms`. */
async function modelWhere(url, ok, ms) {
  const response = await fetch(`${url}/events?key=p277`, { signal: AbortSignal.timeout(ms) });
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
    assert.fail(`no matching model (${error.name}): ${JSON.stringify(last?.run?.worktrees)}`);
  }
  return assert.fail('the event stream ended');
}

/** Run the Web UI server of the repo, with the fake `gh` in this process and in its child processes. */
async function webui(t, r) {
  const before = { FAKE_GH: process.env.FAKE_GH, NODE_OPTIONS: process.env.NODE_OPTIONS };
  Object.assign(process.env, { FAKE_GH: r.env.FAKE_GH, NODE_OPTIONS: r.env.NODE_OPTIONS });
  await import(pathToFileURL(r.preload).href);
  const server = await startServer({ root: r.root, port: 0 });
  t.after(() => {
    server.close();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });
  return server.url.replace(/\/$/u, '');
}

const named = (model, name) => model.run?.worktrees.find((w) => w.name === name);

void test(
  'the Web UI marks the same worktrees, and Clean up runs gc and updates them',
  { timeout: 120e3 },
  async (t) => {
    const r = repo(t);
    const url = await webui(t, r);
    const model = await modelWhere(url, (m) => named(m, 't5-coder')?.stale === true, 40e3);
    assert.ok(named(model, 't5-coder').reason);
    assert.equal(named(model, 'p277-catchup')?.stale, true);
    for (const name of ['t6-coder', 't7-coder']) {
      assert.equal(named(model, name).stale, false, name);
      assert.equal(named(model, name).reason, KEEP, name);
    }
    assert.equal(named(model, 't9-coder').stale, false);

    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'p277', action: 'gc', args: {} }),
    });
    assert.ok(response.ok, `status ${response.status}`);
    const after = await modelWhere(url, (m) => m.run && !named(m, 't5-coder') && !named(m, 'p277-catchup'), 60e3);
    assert.ok(named(after, 't6-coder'));
    assert.ok(existsSync(path.join(r.shared, 'keep.txt')), 'the shared install stays');
  },
);
