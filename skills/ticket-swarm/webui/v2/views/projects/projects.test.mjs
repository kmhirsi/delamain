import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usualFolder } from './projects.mjs';

const at = (...roots) => roots.map((root) => ({ root }));

void test('a new project goes where most of your projects are, or to home when no folder has two', () => {
  assert.equal(usualFolder(at('C:\\tmp\\a', 'C:\\code\\one', 'C:\\code\\two', 'C:\\tmp\\deep\\b')), 'C:\\code');
  assert.equal(usualFolder(at('/home/me/code/one', '/home/me/code/two/')), '/home/me/code');
  assert.equal(usualFolder(at('/a/one', '/b/two')), null);
  assert.equal(usualFolder([]), null);
});
