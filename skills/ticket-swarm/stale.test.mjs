/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, promises, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer } from './webui/webui-server.mjs';
import { staleItems } from './stale.mjs';

const SWARM = fileURLToPath(new URL('swarm.mjs', import.meta.url));
const KEEP = 'keep: unsaved work';

// ---- staleItems (pure) ----

const wt = (name, extra = {}) => {
  const n = /^t(?<n>\d+)-/u.exec(name)?.groups.n;
  const [, role] = name.split('-');
  return {
    name,
    path: `/repo/.claude/worktrees/${name}`,
    branch: n ? `ticket/${n}-${role}` : '',
    sha: `sha-${name}`,
    subject: 'work',
    dirtyFiles: 0,
    added: 0,
    deleted: 0,
    wipRef: null,
    merging: false,
    mergeHead: null,
    ...extra,
  };
};
const saved = (name, extra = {}) => {
  const ref = `refs/swarm/wip/${name.slice(1)}`;
  return wt(name, { wipRef: ref, ...extra });
};

/** `staleItems` for the given data. `merged` lists the worktrees and branches whose commits are in the base. */
function items({ worktrees = [], branches, issues = {}, merged = [], liveRuns = [], openInRuns = [] }) {
  const refs = new Set(merged.flatMap((m) => (typeof m === 'string' ? [m] : [m.sha, m.branch].filter(Boolean))));
  return staleItems({
    worktrees,
    branches: branches ?? worktrees.map((w) => w.branch).filter(Boolean),
    issues,
    inBase: (ref) => refs.has(ref) || refs.has(ref.replace(/^refs\/heads\//u, '')),
    liveRuns,
    openInRuns,
    wipRefs: worktrees.map((w) => w.wipRef).filter(Boolean),
  });
}

const about = (list, w) =>
  list.filter((i) => (w.branch && i.branch === w.branch) || i.path?.replaceAll('\\', '/').endsWith(`/${w.name}`));

function assertStale(list, w, ticket) {
  const found = about(list, w);
  assert.ok(found.length > 0, `${w.name} is listed`);
  for (const i of found) {
    assert.equal(i.keep, false, `${w.name} is stale`);
    assert.ok(typeof i.reason === 'string' && i.reason.length > 0, `${w.name} has a reason`);
    assert.notEqual(i.reason, KEEP);
    assert.equal(i.ticket, ticket);
  }
  return found[0];
}

function assertKept(list, w) {
  const found = about(list, w);
  assert.ok(found.length > 0, `${w.name ?? w.branch} is listed`);
  for (const i of found) {
    assert.equal(i.keep, true);
    assert.equal(i.reason, KEEP);
  }
}

const assertNotStale = (list, w) =>
  assert.deepEqual(
    about(list, w).filter((i) => !i.keep),
    [],
    `${w.name} is not stale`,
  );

const running = (n) => ({ liveRuns: ['p1'], openInRuns: [n] });

void test('a worktree of a closed ticket is stale', () => {
  const w = saved('t5-coder');
  const list = items({ worktrees: [w], issues: { 5: 'CLOSED' } });
  const item = assertStale(list, w, 5);
  assert.ok(item.path, 'the item names the folder');
});

void test('a worktree whose branch is already in the base is stale', () => {
  const w = wt('t6-coder');
  const list = items({ worktrees: [w], issues: { 6: 'OPEN' }, merged: [w], ...running(99) });
  assertStale(list, w, 6);
});

void test('a worktree of a ticket in no run with no live runner is stale', () => {
  const w = saved('t7-coder');
  assertStale(items({ worktrees: [w], issues: { 7: 'OPEN' } }), w, 7);
});

void test('a worktree of an open ticket in a live run is not stale', () => {
  const w = saved('t7-coder');
  assertNotStale(items({ worktrees: [w], issues: { 7: 'OPEN' }, ...running(7) }), w);
});

void test('a catch-up worktree with no merge and its HEAD in the base is stale', () => {
  const w = wt('p277-catchup');
  const list = items({ worktrees: [w], merged: [w], liveRuns: ['p277'] });
  const found = about(list, w);
  assert.equal(found.length, 1);
  assert.equal(found[0].keep, false);
  assert.ok(found[0].reason);
  assert.equal(found[0].branch || null, null);
});

void test('a catch-up worktree with a merge in progress is not stale', () => {
  const w = wt('p277-catchup', { merging: true, mergeHead: 'abc' });
  assertNotStale(items({ worktrees: [w], merged: [w], liveRuns: ['p277'] }), w);
});

void test('a catch-up worktree with its HEAD outside the base is not stale', () => {
  const w = wt('p277-catchup');
  assertNotStale(items({ worktrees: [w] }), w);
});

void test('a branch with no worktree is stale when its ticket is closed or it is in the base', () => {
  const list = items({
    branches: ['ticket/8', 'ticket/9'],
    issues: { 8: 'CLOSED', 9: 'OPEN' },
    merged: ['ticket/8', 'ticket/9'],
    ...running(99),
  });
  for (const n of [8, 9]) {
    const item = list.find((i) => i.branch === `ticket/${n}`);
    assert.ok(item, `ticket/${n} is listed`);
    assert.equal(item.keep, false);
    assert.equal(item.path, null);
    assert.equal(item.ticket, n);
    assert.ok(item.reason);
  }
});

void test('each rule gives its own reason', () => {
  const closed = saved('t5-coder');
  const merged = wt('t6-coder');
  const orphan = saved('t7-coder');
  const catchup = wt('p277-catchup');
  const reasons = [
    items({ worktrees: [closed], issues: { 5: 'CLOSED' }, ...running(99) }),
    items({ worktrees: [merged], issues: { 6: 'OPEN' }, merged: [merged], ...running(6) }),
    items({ worktrees: [orphan], issues: { 7: 'OPEN' } }),
    items({ worktrees: [catchup], merged: [catchup] }),
  ].map((list) => list.find((i) => !i.keep)?.reason);
  assert.ok(reasons.every(Boolean), `reasons: ${reasons.join(' | ')}`);
  assert.equal(new Set(reasons.slice(0, 3)).size, 3, `reasons: ${reasons.join(' | ')}`);
});

void test('uncommitted work keeps a worktree, even of a closed ticket in the base', () => {
  const w = wt('t5-coder', { dirtyFiles: 2, added: 4 });
  assertKept(items({ worktrees: [w], issues: { 5: 'CLOSED' }, merged: [w] }), w);
});

void test('a commit in no base and no wip ref keeps a worktree', () => {
  const w = wt('t5-coder');
  assertKept(items({ worktrees: [w], issues: { 5: 'CLOSED' } }), w);
});

void test('a commit in no base and no wip ref keeps a branch with no worktree', () => {
  const list = items({ branches: ['ticket/8'], issues: { 8: 'CLOSED' } });
  assertKept(list, { branch: 'ticket/8', name: 'ticket-8' });
});

// ---- swarm.mjs gc and the Web UI on a real repository ----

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

const gcRun = ({ root, env }, ...args) =>
  execFileSync(process.execPath, [SWARM, 'gc', ...args], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });

const branchesOf = (root) => git(root, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean);

/** True when a "would remove" line of `out` names the item. */
const wouldRemove = (out, ...names) =>
  out
    .split(/\r?\n/u)
    .filter((l) => l.includes('would remove'))
    .some((l) => names.some((name) => new RegExp(`${name}(?![\\w])`, 'u').test(l)));

void test('gc --dry lists the stale items and removes nothing', { timeout: 120e3 }, (t) => {
  const r = repo(t);
  const out = gcRun(r, '--dry');
  assert.ok(wouldRemove(out, 't5-coder', 'ticket/5-coder', '#5'), out);
  assert.ok(wouldRemove(out, 'ticket/8', '#8'), out);
  assert.ok(wouldRemove(out, 'p277-catchup'), out);
  for (const n of [6, 7, 9]) {
    assert.ok(!wouldRemove(out, `t${n}-coder`, `ticket/${n}-coder`, `#${n}`), out);
  }
  for (const name of ['t5-coder', 't6-coder', 't7-coder', 't9-coder', 'p277-catchup']) {
    assert.ok(existsSync(r.tree(name)), `${name} stays`);
  }
  assert.ok(branchesOf(r.root).includes('ticket/8'));
});

void test('gc removes the stale items, unlinks first and keeps the rest', { timeout: 120e3 }, (t) => {
  const r = repo(t);
  gcRun(r);
  assert.ok(!existsSync(r.tree('t5-coder')));
  assert.ok(!existsSync(r.tree('p277-catchup')));
  assert.ok(existsSync(path.join(r.shared, 'keep.txt')), 'the shared install stays');
  for (const name of ['t6-coder', 't7-coder', 't9-coder']) {
    assert.ok(existsSync(r.tree(name)), `${name} stays`);
  }
  const branches = branchesOf(r.root);
  assert.ok(!branches.includes('ticket/5-coder'));
  assert.ok(!branches.includes('ticket/8'));
  for (const n of [6, 7, 9]) {
    assert.ok(branches.includes(`ticket/${n}-coder`), `ticket/${n}-coder stays`);
  }
});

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
