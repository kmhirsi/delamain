import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { diskTree } from './threat-tree.mjs';

function folder(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'threat-tree-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, '.git'));
  mkdirSync(path.join(base, 'other'));
  writeFileSync(path.join(base, 'other', 'secret.txt'), 'secret');
  writeFileSync(path.join(root, '.git', 'config'), 'x');
  writeFileSync(path.join(root, 'src', 'a.py'), 'pass\n');
  return { base, root };
}

test('only a file inside the repo is there and is read', (t) => {
  const { base, root } = folder(t);
  const tree = diskTree(root);
  assert.equal(tree.has('src/a.py'), true);
  assert.equal(tree.textOf('src/a.py'), 'pass\n');
  const outside = path.join(base, 'other', 'secret.txt');
  const bad = ['../other/secret.txt', 'src/../../other/secret.txt', outside, outside.replaceAll('\\', '/')];
  for (const file of [...bad, 'src', 'src/b.py', '.git/config', 'src\\a.py', './src/a.py', '', '\0', null]) {
    assert.equal(tree.has(file), false, String(file));
    assert.equal(tree.textOf(file), null, String(file));
  }
});

test('a link that leads out of the repo is no file of the repo', (t) => {
  const { base, root } = folder(t);
  symlinkSync(path.join(base, 'other'), path.join(root, 'out'), 'junction');
  assert.equal(diskTree(root).has('out/secret.txt'), false);
});
