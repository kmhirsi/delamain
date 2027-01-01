import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placesStatus } from './webui-places-status.mjs';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function bench() {
  const asked = [];
  let told = 0;
  let at = 0;
  const exec = (file, args, { cwd }) => {
    const { promise, resolve } = Promise.withResolvers();
    asked.push({ cwd, answer: resolve });
    return promise;
  };
  const status = placesStatus({
    exec,
    now: () => at,
    ttl: 3000,
    changed: () => {
      told += 1;
    },
  });
  return { status, asked, told: () => told, to: (ms) => (at = ms) };
}

test('the files of a worktree are read beside the server, and the page is told when they are known', async () => {
  const b = bench();
  assert.deepEqual(b.status.filesIn('one'), []);
  await settle();
  b.asked[0].answer(' M src/a.js\n?? src/b.js\n');
  await settle();
  assert.equal(b.told(), 1);
  assert.deepEqual(b.status.filesIn('one'), ['src/a.js', 'src/b.js']);
  assert.equal(b.asked.length, 1);
});

test('one git runs at a time, and a worktree that waits is asked for once', async () => {
  const b = bench();
  b.status.filesIn('one');
  b.status.filesIn('two');
  b.status.filesIn('one');
  await settle();
  assert.deepEqual(
    b.asked.map((one) => one.cwd),
    ['one'],
  );
  b.asked[0].answer('');
  await settle();
  assert.deepEqual(
    b.asked.map((one) => one.cwd),
    ['one', 'two'],
  );
  b.asked[1].answer('');
});

test('an answer that did not change tells nobody, and the old files stay until the new ones are known', async () => {
  const b = bench();
  b.status.filesIn('one');
  await settle();
  b.asked[0].answer(' M src/a.js\n');
  await settle();
  b.to(4000);
  assert.deepEqual(b.status.filesIn('one'), ['src/a.js']);
  await settle();
  assert.equal(b.asked.length, 2);
  b.asked[1].answer(' M src/a.js\n');
  await settle();
  assert.equal(b.told(), 1);
});

test('closing waits for the git that runs and starts no other', async () => {
  const b = bench();
  b.status.filesIn('one');
  b.status.filesIn('two');
  await settle();
  let done = false;
  const closing = b.status.close().then(() => {
    done = true;
  });
  await settle();
  assert.equal(done, false);
  b.asked[0].answer(' M src/a.js\n');
  await closing;
  assert.equal(b.asked.length, 1);
  assert.equal(b.told(), 0);
});
