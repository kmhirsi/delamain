// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SwarmMerge } from './merge.mjs';
import { cleanWorktree, git, gitOk } from './proc.mjs';

// A git hook exports GIT_* variables: they would point the fixture commands at the real repository.
for (const k of Object.keys(process.env).filter((x) => x.startsWith('GIT_'))) {
  delete process.env[k];
}

/** A main checkout on `main` with a `ticket/33` branch, as on #30 before local main moved. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'wt-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const commit = (file, text) => {
    writeFileSync(path.join(root, file), `${text}\n`);
    git(root, 'add', file);
    git(root, 'commit', '-qm', text);
  };
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.hooksPath', path.join(root, 'no-hooks'));
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '.gitignore');
  commit('a.js', 'start');
  git(root, 'checkout', '-qb', 'ticket/33');
  commit('b.js', 'ticket 33');
  git(root, 'checkout', '-q', 'main');
  const main = git(root, 'rev-parse', 'main').trim();
  return { root, main };
}

/** A leftover worktree folder: it exists inside the main checkout, but has no `.git`. */
function leftover(root) {
  const p = path.join(root, '.claude', 'worktrees', 't33-merge');
  mkdirSync(p, { recursive: true });
  writeFileSync(path.join(p, 'stray.txt'), 'left over\n');
  return p;
}

/** A worktree folder whose `.git` file points at a gitdir that is gone. */
function broken(root) {
  const p = path.join(root, '.claude', 'worktrees', 't33-merge');
  mkdirSync(p, { recursive: true });
  writeFileSync(path.join(p, '.git'), `gitdir: ${path.join(root, '.git', 'worktrees', 'gone')}\n`);
  return p;
}

/** The `this` of a merge step whose integration worktree is `p`. */
function swarm(root, p) {
  const run = Object.create(SwarmMerge.prototype);
  return Object.assign(run, {
    root,
    calls: 0,
    testRe: /\.test\./u,
    wt: () => p,
    intRole: () => 'merge',
    baseOf: () => 'parent/41',
    t: () => ({}),
    setStep: () => null,
    emit: () => null,
    facts: () => '',
    async agent() {
      this.calls++;
      await sleep(0);
      return { resolved: false, summary: 'left to a person' };
    },
  });
}

function assertMainUntouched(root, main) {
  assert.equal(git(root, 'rev-parse', 'main').trim(), main, 'local main must not move');
  assert.equal(git(root, 'branch', '--show-current').trim(), 'main');
  assert.equal(gitOk(root, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'), false, 'no merge left in the main checkout');
  assert.equal(existsSync(path.join(root, 'b.js')), false, 'the ticket file did not land in the main checkout');
}

const cases = [
  ['missing', (root) => path.join(root, '.claude', 'worktrees', 't33-merge')],
  ['a leftover folder without .git', leftover],
  ['broken (gitdir gone)', broken],
];

for (const [name, make] of cases) {
  void test(`a merge step fails when its worktree is ${name}, and local main stays (#33)`, async (t) => {
    const { root, main } = repo(t);
    const p = make(root);
    const run = swarm(root, p);
    await assert.rejects(run.mergeBranch({ n: 33, ref: 'ticket/33', side: 'coder' }));
    assertMainUntouched(root, main);
  });

  void test(`cleaning a worktree that is ${name} fails and leaves the main checkout as it is`, (t) => {
    const { root, main } = repo(t);
    const p = make(root);
    writeFileSync(path.join(root, 'a.js'), 'uncommitted in main\n');
    assert.throws(() => cleanWorktree(p));
    assert.equal(readFileSync(path.join(root, 'a.js'), 'utf8'), 'uncommitted in main\n');
    assertMainUntouched(root, main);
  });
}

void test('a merge step in a real worktree still merges there and leaves local main alone', async (t) => {
  const { root, main } = repo(t);
  const p = path.join(root, '.claude', 'worktrees', 't33-merge');
  git(root, 'worktree', 'add', '-q', p, '-b', 'ticket/33-merge', 'main');
  const run = swarm(root, p);
  await run.mergeBranch({ n: 33, ref: 'ticket/33', side: 'coder' });
  assert.equal(existsSync(path.join(p, 'b.js')), true);
  assertMainUntouched(root, main);
});
