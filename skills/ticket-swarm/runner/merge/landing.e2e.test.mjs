// The landing record of a finished parent (#109): read and write, catch-up in a temp repo, auto merge with fakes.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { autoMerge } from '../commands/automerge.mjs';
import { readLanding, writeLanding } from './landing.mjs';
import { STARTS } from '../commands/start.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}

const PARENT = 7;
const OPTIONS = { timeout: 180_000 };
const T0 = Date.parse('2026-01-01T00:00:00.000Z');

function tempDir(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-landing-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

const landingFile = (root, parent = PARENT) => path.join(root, '.claude', 'swarm', `p${parent}-landing.json`);

/** A directory in the place of the record makes every read and write of it fail. */
const blockRecord = (root) => mkdirSync(landingFile(root), { recursive: true });

// --- read and write ----------------------------------------------------------------------------------

void test('readLanding gives null with no file or an unreadable one', (t) => {
  const root = tempDir(t);
  assert.equal(readLanding(root, PARENT), null);
  mkdirSync(path.dirname(landingFile(root)), { recursive: true });
  writeFileSync(landingFile(root), '{ "parent": 7, "st');
  assert.equal(readLanding(root, PARENT), null);
  rmSync(landingFile(root));
  blockRecord(root);
  assert.equal(readLanding(root, PARENT), null);
});

void test('writeLanding merges the patch, stores the record and returns it', (t) => {
  const root = tempDir(t);
  const first = writeLanding(root, PARENT, { step: 'catchup', state: 'run' });
  assert.equal(first.parent, PARENT);
  assert.equal(first.step, 'catchup');
  const second = writeLanding(root, PARENT, { state: 'failed', reason: 'conflict' });
  assert.equal(second.step, 'catchup', 'a field the patch leaves out is kept');
  assert.equal(second.state, 'failed');
  assert.equal(second.reason, 'conflict');
  assert.deepEqual(readLanding(root, PARENT), second);
  assert.deepEqual(JSON.parse(readFileSync(landingFile(root), 'utf8')), second);
});

void test('writeLanding moves beat on each write and since only on a new step or state', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const root = tempDir(t);
  const at = (s) => new Date(T0 + s * 1000).toISOString();
  const write = (s, patch) => {
    t.mock.timers.setTime(T0 + s * 1000);
    const r = writeLanding(root, PARENT, patch);
    return { since: r.since, beat: r.beat };
  };
  assert.deepEqual(write(0, { step: 'tests', state: 'run' }), { since: at(0), beat: at(0) });
  assert.deepEqual(write(10, {}), { since: at(0), beat: at(10) });
  assert.deepEqual(write(20, { step: 'tests', state: 'run' }), { since: at(0), beat: at(20) });
  assert.deepEqual(write(30, { state: 'done' }), { since: at(30), beat: at(30) });
  assert.deepEqual(write(40, { step: 'ci' }), { since: at(40), beat: at(40) });
});

// --- catch-up in a temp repo -------------------------------------------------------------------------

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

/** A repo where `main` and `parent/7` each hold a commit of their own, without a conflict. */
function makeRepo(t) {
  const root = tempDir(t);
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    // Absolute: in the catch-up worktree `.git` is a file.
    ['core.hooksPath', path.join(root, '.git', 'test-hooks').replaceAll('\\', '/')],
  ]) {
    git(root, 'config', key, value);
  }
  commitFile(root, '.gitignore', '.claude/\n');
  git(root, 'checkout', '-q', '-b', `parent/${PARENT}`);
  commitFile(root, 'parent.txt', 'parent side\n');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'main.txt', 'main side\n');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

const slash = (p) => p.replaceAll('\\', '/');

/** A script in the repo's `.claude/`, as the command line that runs it. */
function script(root, name, body) {
  const file = path.join(root, '.claude', name);
  writeFileSync(file, body);
  return `node "${slash(file)}"`;
}

/** A command that copies the record, as it is while the command runs, to `.claude/seen-<label>.json`. */
function snapshot(root, label) {
  const to = JSON.stringify(path.join(root, '.claude', `seen-${label}.json`));
  return script(
    root,
    `snap-${label}.mjs`,
    `import { copyFileSync } from 'node:fs';\ncopyFileSync(${JSON.stringify(landingFile(root))}, ${to});\n`,
  );
}

const seen = (root, label) => JSON.parse(readFileSync(path.join(root, '.claude', `seen-${label}.json`), 'utf8'));

function catchUp(root, checks, from = 'main') {
  const cfg = {
    root,
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 1,
    projectId: 'P',
    fields: {},
    swarm: { claudeBin: path.join(root, '.claude', 'claude-fake'), autoPause: false, slots: 1, checks },
  };
  return STARTS.catchup({ cfg, current: 'main' }, [String(PARENT), '--from', from]);
}

const merged = (root) => git(root, 'ls-tree', '--name-only', `parent/${PARENT}`).includes('main.txt');

void test('a catch-up records catchup, then tests, which ends done', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const hook = path.join(root, '.git', 'test-hooks', 'pre-merge-commit');
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\n${snapshot(root, 'merge')}\n`);
  chmodSync(hook, 0o755);
  await catchUp(root, [snapshot(root, 'gate')]);

  const during = seen(root, 'merge');
  assert.deepEqual([during.step, during.state], ['catchup', 'run']);
  const gate = seen(root, 'gate');
  assert.deepEqual([gate.step, gate.state], ['tests', 'run']);
  const end = readLanding(root, PARENT);
  assert.deepEqual([end.parent, end.step, end.state], [PARENT, 'tests', 'done']);
  assert.deepEqual(end.checks, []);
  assert.equal(end.reason, null);
  assert.ok(Number.isFinite(Date.parse(end.since)) && Number.isFinite(Date.parse(end.beat)));
});

void test('a failed gate records tests failed with the reason', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const gate = script(root, 'red.mjs', 'process.exit(3);\n');
  await assert.rejects(async () => catchUp(root, [gate]), /gate failed/u);
  const end = readLanding(root, PARENT);
  assert.deepEqual([end.step, end.state], ['tests', 'failed']);
  assert.equal(typeof end.reason, 'string');
  assert.match(end.reason, /red\.mjs|gate/u);
});

void test('a failed catch-up merge records catchup failed with the reason', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await assert.rejects(async () => catchUp(root, [], 'no-such-ref'), /no-such-ref is no commit/u);
  const end = readLanding(root, PARENT);
  assert.deepEqual([end.step, end.state], ['catchup', 'failed']);
  assert.equal(typeof end.reason, 'string');
  assert.match(end.reason, /no-such-ref|merge/u);
});

void test('beat moves while a gate runs (waits over one beat of 10 s)', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const out = path.join(root, '.claude', 'beats.json');
  const gate = script(
    root,
    'slow.mjs',
    `import { readFileSync, writeFileSync } from 'node:fs';
const read = () => JSON.parse(readFileSync(${JSON.stringify(landingFile(root))}, 'utf8'));
const first = read();
await new Promise((done) => setTimeout(done, 15_000));
writeFileSync(${JSON.stringify(out)}, JSON.stringify([first, read()]));
`,
  );
  await catchUp(root, [gate]);
  const [first, later] = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(Date.parse(later.beat) > Date.parse(first.beat), `beat stayed at ${first.beat}`);
  assert.equal(later.since, first.since, 'a beat alone does not move since');
  assert.deepEqual([later.step, later.state], ['tests', 'run']);
});

void test('a record that cannot be written does not stop a catch-up', OPTIONS, async (t) => {
  const root = makeRepo(t);
  blockRecord(root);
  await catchUp(root, []);
  assert.ok(merged(root), 'parent/7 holds main');
  assert.ok(!existsSync(path.join(root, '.claude', 'worktrees', `p${PARENT}-catchup`)));
});

// --- auto merge --------------------------------------------------------------------------------------

const SHA = 'aaaa1111aaaa1111';
const PENDING = [
  { name: 'test', state: 'IN_PROGRESS', bucket: 'pending' },
  { name: 'lint', state: 'SUCCESS', bucket: 'pass' },
];
const GREEN = [
  { name: 'test', state: 'SUCCESS', bucket: 'pass' },
  { name: 'lint', state: 'SUCCESS', bucket: 'pass' },
];
const RED = [{ name: 'test', state: 'FAILURE', bucket: 'fail' }];

const brief = (checks) => checks.map(({ name, bucket }) => ({ name, bucket }));

const ok = (value) => ({ code: 0, out: JSON.stringify(value), err: '' });

/**
 * Run `autoMerge` on a fake GitHub: PR #7 is open and holds `main`. `checks` are the answers of
 * `gh pr checks` in turn (the last one repeats). Each sleep moves the mocked clock and notes the record.
 */
async function land(t, root, over = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: T0 });
  const w = { checks: [GREEN], children: [], blockers: [], mergeable: 'MERGEABLE', noPr: false, ...over };
  const polls = [];
  let answered = null;
  const pr = {
    number: 7,
    url: 'https://github.com/o/r/pull/7',
    baseRefName: 'main',
    headRefName: `parent/${PARENT}`,
    headRefOid: SHA,
    mergeable: w.mergeable,
    state: 'OPEN',
  };
  const calls = { merges: 0, closed: 0 };
  const deps = {
    git: () => 'origin/main',
    gitOk: () => true,
    gh: ([, verb]) => {
      if (verb === 'list') {
        return ok(w.noPr ? [] : [pr]);
      }
      if (verb === 'view') {
        return ok(pr);
      }
      if (verb === 'checks') {
        answered = w.checks.length > 1 ? w.checks.shift() : w.checks[0];
        return ok(answered);
      }
      calls.merges += 1;
      return ok(null);
    },
    getIssue: () => ({ number: PARENT, state: 'OPEN', children: w.children, blockers: w.blockers }),
    closeParent: () => {
      calls.closed += 1;
    },
    catchUp: () => ({ code: 0, out: '' }),
    raise: () => {},
    sleep: async (ms) => {
      const record = readLanding(root, PARENT);
      const age = record ? Date.now() - Date.parse(record.beat) : null;
      polls.push({ record, answered, age });
      assert.ok(polls.length < 1000, 'polled without end');
      t.mock.timers.tick(ms);
    },
    now: () => Date.now(),
    log: () => {},
  };
  // These tests follow the landing record; the proof gate has its own tests in automerge.test.mjs.
  const cfg = { root, repo: 'o/r', swarm: { autoMerge: true, demonstrator: false } };
  const out = await autoMerge(cfg, PARENT, deps);
  return { out, polls, calls, record: readLanding(root, PARENT) };
}

void test('automerge records ci with each check while it waits, then merged done', async (t) => {
  const r = await land(t, tempDir(t), { checks: [PENDING, PENDING, GREEN] });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.ok(r.polls.length >= 2);
  for (const { record, answered } of r.polls) {
    assert.deepEqual([record?.step, record?.state], ['ci', 'run']);
    assert.deepEqual(brief(record.checks), brief(answered));
  }
  assert.deepEqual([r.record.step, r.record.state], ['merged', 'done']);
  assert.equal(r.record.reason, null);
});

void test('beat moves while CI is awaited', async (t) => {
  const r = await land(t, tempDir(t), { checks: [...Array.from({ length: 12 }, () => PENDING), GREEN] });
  assert.equal(r.out.result, 'merged', r.out.reason);
  const first = r.polls[0].record;
  const last = r.polls.at(-1).record;
  assert.ok(Date.parse(last.beat) > Date.parse(first.beat), 'beat moved');
  assert.equal(last.since, first.since, 'since stays while the step does');
  for (const { age } of r.polls) {
    assert.ok(age !== null && age <= 30_000, `beat is ${age} ms old`);
  }
});

for (const [name, over] of [
  ['CI fails', { checks: [RED] }],
  ['the PR is not mergeable', { mergeable: 'CONFLICTING' }],
  ['there is no PR', { noPr: true }],
]) {
  void test(`a held automerge records held with its reason: ${name}`, async (t) => {
    const r = await land(t, tempDir(t), over);
    assert.equal(r.out.result, 'held', r.out.reason);
    assert.equal(r.record?.state, 'held');
    assert.equal(r.record.reason, r.out.reason);
    assert.equal(r.record.parent, PARENT);
  });
}

void test('a merge after a hold clears the reason', async (t) => {
  const root = tempDir(t);
  writeLanding(root, PARENT, { step: 'ci', state: 'held', reason: 'CI failed (test)', checks: brief(RED) });
  const r = await land(t, root);
  assert.deepEqual([r.record.step, r.record.state, r.record.reason], ['merged', 'done', null]);
});

void test('an automerge that answers wait leaves no step running', async (t) => {
  const r = await land(t, tempDir(t), { children: [{ number: 50, state: 'OPEN' }] });
  assert.equal(r.out.result, 'wait', r.out.reason);
  assert.notEqual(r.record?.state, 'run');
});

void test('a record that cannot be written does not stop an automerge', async (t) => {
  const root = tempDir(t);
  blockRecord(root);
  const r = await land(t, root, { checks: [PENDING, GREEN] });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.merges, 1);
  assert.equal(r.calls.closed, 1);
});
