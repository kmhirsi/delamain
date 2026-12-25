import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inPrivateMode } from './private-mode.mjs';
import { runChecks } from '../index.mjs';
import { enterPrivate } from '../../private/state.mjs';
import { SHARED, teamRepo, write } from '../../fixtures/private-repos.mjs';

const gate = {
  id: 'lint-strict',
  group: 'gates',
  status: 'fail',
  detail: 'weak',
  blocking: true,
  fix: { prompt: 'x' },
};

test('outside private mode the rows stay as they are', (t) => {
  const { mine } = teamRepo(t);
  assert.deepEqual(inPrivateMode(mine, [gate]), [gate]);
});

test('what only their repo could fix is not counted, blocks nothing and has no button', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  const [row] = inPrivateMode(mine, [gate]);
  assert.deepEqual([row.optional, row.blocking, row.fix], [true, false, undefined]);
  assert.match(row.detail, /theirs/u);
  const [doc] = inPrivateMode(mine, [{ ...gate, id: 'coding-standards-doc', blocking: false }]);
  assert.equal(doc.optional, undefined);
  assert.match(doc.fix.prompt, /never add it to git/u);
});

test('your CLAUDE.local.md stands in for a CLAUDE.md the repo lacks', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  const missing = { id: 'claude-md', group: 'context', status: 'fail', detail: 'CLAUDE.md is missing' };
  const [before] = inPrivateMode(mine, [missing]);
  assert.match(before.fix.prompt, /CLAUDE\.local\.md/u);
  write(mine, 'CLAUDE.local.md', 'rules\n');
  const [after] = inPrivateMode(mine, [missing]);
  assert.equal(after.status, 'pass');
});

test('the setup prompt of a private repo never asks to change their files', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  const health = runChecks({ root: mine, exec: () => '', only: ['context', 'gates'] });
  assert.match(health.setup, /private mode/iu);
  assert.doesNotMatch(health.setup.split('How to work:')[0], /git hooks/u);
  assert.ok(
    health.checks.every(
      (c) =>
        c.group !== 'gates' || ['pass', 'skip'].includes(c.status) || c.optional || c.id === 'coding-standards-doc',
    ),
  );
});
