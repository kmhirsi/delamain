import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PLANNED, STATUSES } from '../../../update-gh-board/board.mjs';
import { partsOf } from '../../webui/setup/setup-repair.mjs';
import { trackerChecks } from './tracker.mjs';

const field = (id, names) => ({ id, options: Object.fromEntries(names.map((name) => [name, `o-${name}`])) });

const BOARD = {
  owner: 'acme',
  number: 4,
  repo: 'acme/shop',
  projectId: 'PVT_1',
  fields: { status: field('F_status', STATUSES), planned: field('F_planned', PLANNED), rounds: { id: 'F_rounds' } },
};

function trackerOf(t, words) {
  const root = mkdtempSync(path.join(tmpdir(), 'tracker-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(BOARD));
  const exec = () => {
    throw Object.assign(new Error('gh failed'), { stderr: words });
  };
  return trackerChecks
    .filter((check) => check.id !== 'gh-login')
    .map((check) => () => ({ id: check.id, ...check.run(root, { exec }) }));
}

for (const words of [
  'GraphQL: API rate limit already exceeded for user ID 1.',
  'unknown owner type',
  'HTTP 502: Bad Gateway',
  'error connecting to api.github.com',
]) {
  void test(`a board that GitHub does not show is not checked, and is not a repair: ${words}`, (t) => {
    const checks = trackerOf(t, words).map((run) => run());
    for (const check of checks) {
      assert.deepEqual([check.status, check.unread], ['skip', true]);
      assert.ok(check.detail.startsWith('GitHub did not answer') && check.detail.endsWith(words), check.detail);
    }
    const board = partsOf({ checks }).find((part) => part.id === 'board');
    assert.deepEqual(board, { id: 'board', ok: true, words: 'GitHub did not answer, so it was not checked' });
  });
}

void test('a board that is gone on GitHub still fails', (t) => {
  const words = 'GraphQL: Could not resolve to a ProjectV2 with the number 4.';
  for (const run of trackerOf(t, words)) {
    assert.throws(run, (error) => error.stderr === words);
  }
});
