import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { threadId } from 'node:worker_threads';
import { keptThread } from './kept-thread.mjs';

const CALLS = pathToFileURL(path.join(import.meta.dirname, '../..', 'fixtures', 'off-thread', 'kept.mjs'));
const OPTIONS = { timeout: 30_000 };

function thread(t) {
  const made = keptThread(CALLS);
  t.after(() => made.close());
  return made;
}

test('the calls run in one worker, which keeps its state, and each gets its own answer', OPTIONS, async (t) => {
  const { call } = thread(t);
  const answers = await Promise.all(['a', 'b', 'c'].map((text) => call('count', text)));
  assert.deepEqual(
    answers.map(({ text, calls }) => [text, calls]),
    [
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ],
  );
  assert.equal(new Set(answers.map((one) => one.threadId)).size, 1);
  assert.notEqual(answers[0].threadId, threadId);
});

test('the caller goes on while a call is busy', OPTIONS, async (t) => {
  const { call } = thread(t);
  await call('count', 'started');
  let done = false;
  const busy = call('busy', 1500).then(() => {
    done = true;
  });
  await sleep(50);
  assert.equal(done, false, 'a timer of the caller fires during the call');
  await busy;
});

test('an error and a missing function reject that call only', OPTIONS, async (t) => {
  const { call } = thread(t);
  await assert.rejects(call('fail', 'no map'), /no map/u);
  await assert.rejects(call('nothing'), /exports no function nothing/u);
  assert.equal((await call('count', 'after')).calls, 1);
});

test('when the worker ends, every waiting call rejects and the next call has a new worker', OPTIONS, async (t) => {
  const { call } = thread(t);
  const first = await call('count', 'first');
  const waiting = [call('leave'), call('count', 'lost')];
  const ended = await Promise.allSettled(waiting);
  assert.deepEqual(
    ended.map((one) => one.status),
    ['rejected', 'rejected'],
  );
  assert.match(ended[1].reason.message, /exited with code 3/u);
  const next = await call('count', 'next');
  assert.equal(next.calls, 1);
  assert.notEqual(next.threadId, first.threadId);
});

test('an idle worker does not keep the process alive', OPTIONS, async () => {
  const helper = JSON.stringify(String(new URL('kept-thread.mjs', import.meta.url)));
  const script = `import(${helper})
    .then(({ keptThread }) => keptThread(${JSON.stringify(String(CALLS))}).call('count', 'answered'))
    .then(({ text }) => console.log(text));`;
  const run = promisify(execFile);
  const { stdout } = await run(process.execPath, ['-e', script], { timeout: 20_000 });
  assert.equal(stdout.trim(), 'answered');
});

test('a worker that is still loading its module is stopped only after the load', OPTIONS, async () => {
  const made = keptThread(pathToFileURL(path.join(path.dirname(fileURLToPath(CALLS)), 'slow-load.mjs')));
  const started = performance.now();
  const answer = made.call('hello').catch(() => 'stopped');
  await made.close();
  assert.ok(performance.now() - started >= 390, 'Node crashes when a module that loads is stopped');
  assert.match(await answer, /hello|stopped/u);
  await keptThread(CALLS).close();
});

test(
  'no module of the server waits at its top level, for a worker stopped on it takes Node down',
  OPTIONS,
  async () => {
    const server = fileURLToPath(new URL('webui-server.mjs', import.meta.url));
    const script = `require(${JSON.stringify(server)}); console.log('loaded'); process.exit();`;
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, ['--input-type=commonjs', '-e', script], { timeout: 25_000 });
    assert.equal(stdout.trim(), 'loaded');
  },
);
