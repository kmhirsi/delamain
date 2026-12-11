import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retryLocked } from './proc.mjs';

const held = () =>
  Object.assign(new Error('Command failed: git reset --hard HEAD'), {
    stderr: "fatal: Unable to create 'C:/r/.git/worktrees/t1-merge/index.lock': File exists.",
  });

test('a git call retries while another process holds its lock, then returns', () => {
  let calls = 0;
  const out = retryLocked(
    () => {
      calls++;
      if (calls < 3) {
        throw held();
      }
      return 'ok';
    },
    { pauseMs: 1 },
  );
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
});

test('a lock still held after the last try throws the git error', () => {
  let calls = 0;
  assert.throws(
    () =>
      retryLocked(
        () => {
          calls++;
          throw held();
        },
        { tries: 3, pauseMs: 1 },
      ),
    /index\.lock|reset/u,
  );
  assert.equal(calls, 3);
});

test('any other git failure throws at once', () => {
  let calls = 0;
  assert.throws(() =>
    retryLocked(
      () => {
        calls++;
        throw Object.assign(new Error('Command failed'), { stderr: 'fatal: bad revision' });
      },
      { pauseMs: 1 },
    ),
  );
  assert.equal(calls, 1);
});
