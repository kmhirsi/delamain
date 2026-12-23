import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { changesOf, freshProblems, parseNumstat } from './webui-codebase-changes.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const DAY = 24 * 60 * 60 * 1000;
const gitIn = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

function commit(root, message) {
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '--no-verify', '-m', message);
}

function repoOf(t) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  return repo.root;
}

function forbid(root, from, deny) {
  const file = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ health: { architecture: { rules: [{ from, deny }] } } }));
}

test('the numbers of git are read with a rename, a binary file and a name with a space', () => {
  const out = ['3\t1\ta.mjs', '-\t-\tlogo.png', '2\t0\t', 'old name.mjs', 'new name.mjs', ''].join('\0');
  assert.deepEqual(parseNumstat(out), [
    { path: 'a.mjs', added: 3, removed: 1 },
    { path: 'logo.png', added: 0, removed: 0 },
    { path: 'new name.mjs', from: 'old name.mjs', added: 2, removed: 0 },
  ]);
  assert.deepEqual(parseNumstat(''), []);
});

const rule = (...pairs) => ({ id: 'rule:A->B', severity: 'error', pairs });

test('a problem is new when its import or its id was not there, a renamed file keeps its old ones', () => {
  const before = { findings: [rule(['a/old.mjs', 'b/x.mjs'], ['a/gone.mjs', 'b/x.mjs']), { id: 'cycle:A' }] };
  const now = {
    findings: [
      rule(['a/new.mjs', 'b/x.mjs'], ['a/fresh.mjs', 'b/x.mjs']),
      { id: 'around:A->B', severity: 'warning' },
      { id: 'pair:1', severity: 'info' },
    ],
  };
  assert.deepEqual(freshProblems(now, before, [{ path: 'a/new.mjs', from: 'a/old.mjs' }]), {
    fresh: [{ id: 'rule:A->B', pairs: [['a/fresh.mjs', 'b/x.mjs']] }, { id: 'around:A->B' }],
    fixed: 2,
  });
});

test('a risk is no old problem that is gone, whether it was accepted before or is reopened now', () => {
  const risk = { id: 'security:hard:git', lens: 'security', severity: 'warning' };
  const before = { findings: [], accepted: [risk] };
  assert.deepEqual(freshProblems({ findings: [], accepted: [] }, before), { fresh: [], fixed: 0 });
});

test('a branch is held against the default one, with what is not committed, and a new rule break is found', async (t) => {
  const root = repoOf(t);
  forbid(root, 'cli/**', 'physics/**');
  commit(root, 'Rules');
  gitIn(root, 'checkout', '-q', '-b', 'side');
  appendFileSync(path.join(root, 'cli', 'export.mjs'), "import { step } from '../physics/index.mjs';\nstep();\n");
  rmSync(path.join(root, 'helpers', 'index.mjs'), { force: true });
  commit(root, 'Side');
  writeFileSync(path.join(root, 'cli', 'later.mjs'), 'export const later = 1;\n');
  const quick = await changesOf(root);
  assert.equal(quick.since, 'branch');
  assert.equal(quick.commits, 1);
  const of = (name) => quick.files.find((file) => file.path === name);
  assert.deepEqual([of('cli/export.mjs').added, of('cli/export.mjs').removed], [2, 0]);
  assert.equal(of('cli/later.mjs').added, 1, 'a file that is not committed yet');
  assert.equal(quick.fresh, undefined, 'the problems are asked for');
  const full = await changesOf(root, { problems: true });
  const broken = full.fresh.find((one) => one.id.startsWith('rule:'));
  assert.deepEqual(broken.pairs, [['cli/export.mjs', 'physics/index.mjs']]);
});

test('on the default branch it is the last day, or the week when the day has nothing', async (t) => {
  const root = repoOf(t);
  const first = await changesOf(root);
  assert.equal(first.since, 'day');
  assert.equal(first.base, null, 'the repo is younger than a day: all of it is new');
  assert.ok(first.files.length > 5 && first.files.every((file) => file.removed === 0));
  const later = await changesOf(root, { now: Date.now() + 3 * DAY });
  assert.equal(later.since, 'week');
  const old = await changesOf(root, { now: Date.now() + 30 * DAY, problems: true });
  assert.deepEqual([old.files, old.fresh, old.fixed], [[], [], 0]);
});

test('a branch that is not checked out has its own changes, and an unknown one is refused', async (t) => {
  const root = repoOf(t);
  gitIn(root, 'checkout', '-q', '-b', 'side');
  appendFileSync(path.join(root, 'cli', 'export.mjs'), 'export const side = 1;\n');
  commit(root, 'Side');
  gitIn(root, 'checkout', '-q', 'main');
  const found = await changesOf(root, { branch: 'side' });
  assert.deepEqual(
    found.files.map((file) => file.path),
    ['cli/export.mjs'],
  );
  await assert.rejects(changesOf(root, { branch: 'nowhere' }), /no local branch/u);
});
