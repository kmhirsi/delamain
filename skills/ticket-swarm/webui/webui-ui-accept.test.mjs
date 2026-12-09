// Accept and Waive in the UI check tab (SPEC 5.13): commits to `parent/<n>` in a temp git repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { acceptShot, waiveCheck } from './webui-ui-accept.mjs';

const DIR = 'docs/mockups/p5';
const LOOK = { id: 'look', kind: 'look', text: 'Same tones as the mockup' };
const BELL = { id: 'bell', kind: 'present', text: 'A bell button', a: { role: 'button', name: 'Inbox*' } };

const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

/** A temp repo on `main` with `parent/5` holding the mockup folder, and `parent/5` not checked out. */
function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ui-accept-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  run(root, 'init', '-q', '-b', 'main');
  run(root, 'config', 'user.email', 't@example.com');
  run(root, 'config', 'user.name', 'T');
  run(root, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(root, 'README.md'), 'hi\n');
  run(root, 'add', '.');
  run(root, 'commit', '-q', '-m', 'init');
  run(root, 'branch', 'parent/5');
  const wt = path.join(root, '..', `${path.basename(root)}-wt`);
  run(root, 'worktree', 'add', '-q', wt, 'parent/5');
  mkdirSync(path.join(wt, ...DIR.split('/')), { recursive: true });
  const screen = { id: 'home', html: 'home.html', png: 'home.png', version: 1, outdated: false, checks: [BELL, LOOK] };
  writeFileSync(path.join(wt, DIR, 'checks.json'), JSON.stringify({ parent: 5, screens: [screen] }, null, 2));
  writeFileSync(path.join(wt, DIR, 'home.html'), '<p>home</p>');
  writeFileSync(path.join(wt, DIR, 'home.png'), 'old-png');
  run(wt, 'add', '.');
  run(wt, 'commit', '-q', '-m', 'mockups');
  run(root, 'worktree', 'remove', '--force', wt);
  return root;
}

const show = (root, file) => run(root, 'show', `parent/5:${DIR}/${file}`);
const screenOf = (root) => JSON.parse(show(root, 'checks.json')).screens[0];

void test('Accept commits the new PNG and the next version to parent/<n> only', (t) => {
  const root = makeRepo(t);
  const mainBefore = run(root, 'rev-parse', 'main');
  const parentBefore = run(root, 'rev-parse', 'parent/5');
  const out = acceptShot({ root, parent: 5, screen: 'home', png: Buffer.from('new-png') });
  assert.equal(out.version, 2);
  assert.equal(run(root, 'rev-parse', 'parent/5'), out.commit);
  assert.equal(run(root, 'rev-parse', `${out.commit}^`), parentBefore);
  assert.equal(show(root, 'home.png'), 'new-png');
  const screen = screenOf(root);
  assert.equal(screen.version, 2);
  assert.equal(screen.outdated, true);
  assert.deepEqual(screen.checks, [BELL, LOOK]);
  assert.equal(run(root, 'rev-parse', 'main'), mainBefore);
  assert.equal(run(root, 'status', '--porcelain'), '');
  assert.equal(existsSync(path.join(root, 'docs')), false);
});

void test('Accept twice gives version 3', (t) => {
  const root = makeRepo(t);
  acceptShot({ root, parent: 5, screen: 'home', png: Buffer.from('a') });
  const out = acceptShot({ root, parent: 5, screen: 'home', png: Buffer.from('b') });
  assert.equal(out.version, 3);
  assert.equal(show(root, 'home.png'), 'b');
});

void test('Waive writes the reason and the time and commits to parent/<n> only', (t) => {
  const root = makeRepo(t);
  const mainBefore = run(root, 'rev-parse', 'main');
  const now = new Date('2026-12-10T09:00:00Z');
  const out = waiveCheck({ root, parent: 5, screen: 'home', check: 'look', reason: 'Tones change later', now });
  assert.equal(run(root, 'rev-parse', 'parent/5'), out.commit);
  const checks = screenOf(root).checks;
  const look = checks.find((c) => c.id === 'look');
  assert.equal(look.waived.reason, 'Tones change later');
  assert.equal(new Date(look.waived.at).toISOString(), '2026-12-10T09:00:00.000Z');
  assert.equal(checks.find((c) => c.id === 'bell').waived, undefined);
  assert.equal(run(root, 'rev-parse', 'main'), mainBefore);
  assert.equal(run(root, 'status', '--porcelain'), '');
});

void test('A second Waive of the same check changes the reason', (t) => {
  const root = makeRepo(t);
  waiveCheck({
    root,
    parent: 5,
    screen: 'home',
    check: 'look',
    reason: 'First',
    now: new Date('2026-12-10T09:00:00Z'),
  });
  waiveCheck({
    root,
    parent: 5,
    screen: 'home',
    check: 'look',
    reason: 'Second',
    now: new Date('2026-12-11T09:00:00Z'),
  });
  const look = screenOf(root).checks.find((c) => c.id === 'look');
  assert.equal(look.waived.reason, 'Second');
});

void test('Waive needs a reason', (t) => {
  const root = makeRepo(t);
  const before = run(root, 'rev-parse', 'parent/5');
  for (const reason of ['', '   ', undefined]) {
    assert.throws(() => waiveCheck({ root, parent: 5, screen: 'home', check: 'look', reason, now: new Date() }));
  }
  assert.equal(run(root, 'rev-parse', 'parent/5'), before);
});

void test('Waive of an unknown check or screen changes nothing', (t) => {
  const root = makeRepo(t);
  const before = run(root, 'rev-parse', 'parent/5');
  assert.throws(() => waiveCheck({ root, parent: 5, screen: 'home', check: 'nope', reason: 'x', now: new Date() }));
  assert.throws(() => waiveCheck({ root, parent: 5, screen: 'nope', check: 'look', reason: 'x', now: new Date() }));
  assert.equal(run(root, 'rev-parse', 'parent/5'), before);
});

void test('The saved file is readable back after Waive', (t) => {
  const root = makeRepo(t);
  waiveCheck({ root, parent: 5, screen: 'home', check: 'bell', reason: 'r', now: new Date() });
  assert.ok(readFileSync(path.join(root, 'README.md'), 'utf8').length > 0);
  assert.equal(screenOf(root).checks.find((c) => c.id === 'bell').waived.reason, 'r');
});
