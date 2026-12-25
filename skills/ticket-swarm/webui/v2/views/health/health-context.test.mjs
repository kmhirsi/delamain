import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthContext, healthDocsContext } from './health-context.mjs';

const health = {
  done: 1,
  total: 3,
  blocking: 1,
  checks: [
    { id: 'cli', title: 'CLI and sign-in', status: 'fail', blocking: true, detail: 'Not signed in.' },
    { id: 'docs', title: 'Docs', status: 'warn', detail: 'No glossary.' },
    { id: 'git', title: 'Git', status: 'pass' },
  ],
};

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('a repo with a blocking failure is not ready and names the failing check', () => {
  const seen = healthContext({ health, branch: 'main' });

  assert.equal(byId(seen, 'ready').detail, '1 blocking check');
  assert.deepEqual(byId(seen, 'ready').lines, [
    'The repo is not ready for agents: 1 blocking check fails.',
    '1 of 3 set up. 3 checks, 1 fail, 1 warn.',
    'The checks are of the branch main.',
  ]);
  assert.deepEqual(byId(seen, 'failing').lines, ['The check CLI and sign-in fails: Not signed in. It blocks Start.']);
});

test('warnings come from the checks and the leftovers, and passes are off', () => {
  const seen = healthContext({ health, warnings: [{ text: 'Old lockfile', blocking: true }] });

  assert.deepEqual(byId(seen, 'warnings').lines, [
    'The check Docs warns: No glossary.',
    'Warning: Old lockfile It blocks Start.',
  ]);
  assert.equal(byId(seen, 'warnings').detail, '2 warnings');
  assert.equal(byId(seen, 'passing').off, true);
  assert.deepEqual(byId(seen, 'passing').lines, ['The check Git passes.']);
});

test('with no result yet the page says so', () => {
  const seen = healthContext({ health: null });

  assert.deepEqual(byId(seen, 'ready').lines, ['The checks have no result yet.']);
  assert.deepEqual(byId(seen, 'failing').lines, []);
});

test('a ready repo says it is ready', () => {
  const seen = healthContext({ health: { done: 0, total: 0, left: 0, blocking: 0, checks: [] } });

  assert.equal(byId(seen, 'ready').detail, 'Ready');
});

test('the docs pages name the page the owner reads', () => {
  assert.equal(healthDocsContext(['glossary']).items[0].detail, 'glossary');
  assert.equal(healthDocsContext([]).items[0].detail, 'The index');
});
