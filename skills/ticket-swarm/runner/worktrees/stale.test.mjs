import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { staleItems } from './stale.mjs';
import { git, staleRepo as repo } from '../../fixtures/stale-repo.mjs';

const SWARM = fileURLToPath(new URL('../../swarm.mjs', import.meta.url));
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

// ---- swarm.mjs gc on a real repository ----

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
