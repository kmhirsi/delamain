import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leadOf, linesOf } from './webui-codebase-lines.mjs';

const many = (folder, count) => Array.from({ length: count }, (_, i) => `${folder}/f${i}.c`);

void test('a repo within the limit keeps one line per file', () => {
  assert.deepEqual(
    [...linesOf(['a.c', 'b/c.c'], 2)],
    [
      ['a.c', ['a.c']],
      ['b/c.c', ['b/c.c']],
    ],
  );
});

void test('a repo past the limit is cut into folders, the largest first, and no file is lost or on two lines', () => {
  const files = ['main.c', ...many('drivers/net', 90), ...many('drivers/usb', 50), 'drivers/base.c', ...many('fs', 3)];
  const lines = linesOf(files, 6);
  assert.deepEqual([...lines.keys()].toSorted(), ['drivers/*', 'drivers/net/', 'drivers/usb/', 'fs/', 'main.c']);
  assert.deepEqual([...lines.values()].flat().toSorted(), files.toSorted());
});

void test('a small folder is cut into its files while there is room, and a wide one stays one line', () => {
  const files = [...many('wide', 60), ...many('small', 4)];
  const lines = linesOf(files, 10);
  assert.equal(lines.get('wide/').length, 60);
  assert.deepEqual(
    [...lines.keys()].filter((name) => name.startsWith('small')),
    many('small', 4),
  );
});

void test('the lead of a folder is the file of its own name, then the usual first file', () => {
  assert.equal(leadOf('fs/ext4/', ['fs/ext4/acl.c', 'fs/ext4/ext4.h', 'fs/ext4/super.c']), 'fs/ext4/ext4.h');
  assert.equal(leadOf('src/*', ['src/a.ts', 'src/index.ts']), 'src/index.ts');
  assert.equal(leadOf('lib/', ['lib/deep/a.c', 'lib/b.c']), 'lib/b.c');
});
