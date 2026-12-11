// The tracker checks that read the Board: the GitHub API card with the rate-limit waits, and the Board size.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RATE_WAIT, gh, recordWait } from '../../../update-gh-board/github.mjs';
import { boardRoot, clock, failure, fakeGh } from '../../fixtures/fake-board.mjs';
import { trackerChecks } from './tracker.mjs';

// `recordWait` writes under the repo of the cwd, so each test runs in its own temporary repo.
const home = process.cwd();
const dirs = [];
function sandbox() {
  const root = mkdtempSync(path.join(tmpdir(), 'gh-waits-'));
  dirs.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  process.chdir(root);
  return root;
}
sandbox();
const rootsDir = mkdtempSync(path.join(tmpdir(), 'board-roots-'));
dirs.push(rootsDir);
after(() => {
  process.chdir(home);
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const LIMITED = 'gh: You have exceeded a secondary rate limit.';

/** A gh that fails with each of `errors` in turn, then prints `ok`. */
function flaky(errors) {
  let count = 0;
  return () => {
    const error = errors[count++];
    if (error) {
      throw failure(error);
    }
    return 'ok';
  };
}

/** Makes `count` rate-limit waits of `args`, recorded by `recordWait`, as a real `gh` call is. */
function waitOut(args, count) {
  for (let left = count; left > 0; left -= RATE_WAIT.tries) {
    const call = flaky(Array.from({ length: Math.min(left, RATE_WAIT.tries) }, () => LIMITED));
    gh(args, { call, wait: () => {}, record: recordWait });
  }
}

/** The GitHub API check of the repo `root` at the time `at`, with half of each budget used. */
function card(root, at) {
  const check = trackerChecks.find((c) => c.title === 'GitHub API');
  assert.ok(check, 'a tracker check titled "GitHub API"');
  const budget = { limit: 5000, used: 2500, remaining: 2500, reset: Math.floor(at / 1000) + 1800 };
  const exec = () => JSON.stringify({ resources: { core: budget, graphql: budget } });
  return check.run(root, { exec, now: () => at });
}

void test('the card shows the waits of the last hour, and warns for 10 minutes after one', () => {
  const root = sandbox();
  waitOut(['issue', 'view', '12'], 73);
  const at = Date.now();

  const fresh = card(root, at);
  assert.equal(fresh.status, 'warn');
  assert.match(JSON.stringify(fresh), /\b73\b/u, 'the count of waits');
  assert.match(JSON.stringify(fresh), /issue\W+view/u, 'the call the last wait held');

  const older = card(root, at + 11 * 60_000);
  assert.equal(older.status, 'pass');
  assert.match(JSON.stringify(older), /issue\W+view/u);

  const gone = card(root, at + 61 * 60_000);
  assert.equal(gone.status, 'pass');
  assert.doesNotMatch(JSON.stringify(gone), /issue\W+view/u);
});

/** The Board size check of a fake board with the item limit `limit`. */
function boardSize(limit) {
  const check = trackerChecks.find((c) => c.title === 'Board size');
  assert.ok(check, 'a tracker check titled "Board size"');
  const fake = fakeGh();
  const size = check.run(boardRoot(rootsDir, { boardItemLimit: limit }), {
    exec: (_cmd, args) => fake.exec(args),
    now: clock,
  });
  assert.deepEqual(fake.deletes, [], 'the check deletes nothing');
  return size;
}

void test('the Board size check shows the count, the limit and the archivable count, and warns past 80%', () => {
  const full = boardSize(10);
  assert.equal(full.status, 'warn', '9 of 10 items is past 80%');
  assert.match(full.detail, /\b9\b/u, 'the item count');
  assert.match(full.detail, /\b10\b/u, 'the limit');
  assert.match(full.detail, /\b3\b/u, 'the 3 finished items');
  assert.match(JSON.stringify(full.fix), /board\.mjs\W+archive/u, 'the archive command as the fix');

  const roomy = boardSize(100);
  assert.equal(roomy.status, 'pass', '9 of 100 items');
  assert.match(roomy.detail, /\b100\b/u);
});
