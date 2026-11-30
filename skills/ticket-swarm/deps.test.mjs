// The shared installs: which of them a checkout links to.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { linkedDeps } from './deps.mjs';

void test('linkedDeps names the install a link points to, also when the install is gone', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'deps-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = path.join(root, '.claude', 'worktrees', 'deps-0a1b', 'node_modules');
  mkdirSync(install, { recursive: true });
  const share = { dirs: ['node_modules'] };
  assert.deepEqual(linkedDeps(share, root), []);
  symlinkSync(install, path.join(root, 'node_modules'), 'junction');
  assert.deepEqual(linkedDeps(share, root), ['0a1b']);
  rmSync(install, { recursive: true });
  assert.deepEqual(linkedDeps(share, root), ['0a1b']);
});
