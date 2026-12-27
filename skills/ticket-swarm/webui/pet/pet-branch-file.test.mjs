import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { branchFileView } from './pet-branch-file.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const root = mkdtempSync(path.join(tmpdir(), 'pet-branch-'));
after(() => rmSync(root, { recursive: true, force: true }));
const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], {
    cwd: root,
  });
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
git('init', '-q', '-b', 'main');
write('src/app.py', 'a = 1\n');
git('add', '.');
git('commit', '-qm', 'one');
git('switch', '-qc', 'feat/two');
write('src/app.py', 'a = 2\nb = 3\n');
write('src/pic.bin', 'a\0b');
write('src/long.txt', 'x'.repeat(99).concat('\n').repeat(12_000));
git('add', '.');
git('commit', '-qm', 'two');
git('switch', '-q', 'main');

test('a file of another branch is read from git, and the checkout stays as it is', async () => {
  const view = await branchFileView(root, 'feat/two', 'src/app.py');
  assert.deepEqual(view, { path: 'src/app.py', size: 12, kind: 'text', text: 'a = 2\nb = 3\n', lines: 2 });
  assert.equal((await branchFileView(root, 'main', 'src/app.py')).text, 'a = 1\n');
  assert.equal(String(git('status', '--porcelain')), '');
});

test('a file that is not text says so, and a long one is cut at a whole line', async () => {
  assert.equal((await branchFileView(root, 'feat/two', 'src/pic.bin')).kind, 'binary');
  const long = await branchFileView(root, 'feat/two', 'src/long.txt');
  assert.deepEqual([long.cut, long.size, long.text.endsWith('x\n')], [true, 1_200_000, true]);
});

const refused = (branch, file, status) => assert.rejects(branchFileView(root, branch, file), { status });

test('only a file of a local branch is read', async () => {
  await refused('feat/two', '../outside.txt', 403);
  await refused('feat/two', 'src/gone.py', 404);
  await refused('feat/two', 'src', 404);
  await refused('gone', 'src/app.py', 404);
  await refused('--upload-pack=x', 'src/app.py', 404);
  await refused('HEAD', 'src/app.py', 404);
});
