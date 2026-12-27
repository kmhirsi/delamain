import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { readArchitecture, recordArchitecture } from './architecture.mjs';
import { checkoutOf } from './checkout.mjs';

const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const exec = (cmd, args, options) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV, ...options });

function repoOf(t) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  return repo.root;
}

const checkoutNow = async (root) => checkoutOf(root, undefined, exec);

function counted({ stamp, head, files }, onRead = () => {}) {
  const read = { times: 0 };
  const checkout = {
    stamp,
    head,
    get files() {
      read.times += 1;
      onRead(read.times);
      return files;
    },
  };
  return { checkout, read };
}

test('two that ask for the map of the same files at once get it from one read', async (t) => {
  const root = repoOf(t);
  const { checkout, read } = counted(await checkoutNow(root));
  const [page, health] = await Promise.all([1, 2].map(() => recordArchitecture({ root, exec, checkout })));
  assert.equal(read.times, 1);
  assert.equal(page.sha, checkout.stamp);
  assert.deepEqual(health, JSON.parse(JSON.stringify(page)));
});

test('when the read stops midway, the one that waits reads the map itself', async (t) => {
  const root = repoOf(t);
  const { checkout, read } = counted(await checkoutNow(root), (times) => {
    if (times === 1) {
      throw new Error('the reader died');
    }
  });
  const [first, second] = await Promise.allSettled([1, 2].map(() => recordArchitecture({ root, exec, checkout })));
  assert.match(first.reason.message, /the reader died/u);
  assert.equal(read.times, 2);
  assert.equal(second.value.sha, checkout.stamp);
  assert.ok(second.value.files.length > 0);
});

test('files that change during a read give their own map, and the older map does not replace it', async (t) => {
  const root = repoOf(t);
  const slowLog = async (cmd, args, options) => {
    if (args.includes('log')) {
      await sleep(3000);
    }
    return exec(cmd, args, options);
  };
  const before = await checkoutNow(root);
  const older = recordArchitecture({ root, exec: slowLog, checkout: before });
  await sleep(500);
  writeFileSync(path.join(root, 'saves', 'fresh.mjs'), 'export const fresh = 1;\n');
  exec('git', ['-C', root, 'add', '-A']);
  exec('git', ['-C', root, 'commit', '-q', '--no-verify', '-m', 'Fresh']);
  const after = await checkoutNow(root);
  assert.notEqual(after.stamp, before.stamp);
  const current = await recordArchitecture({ root, exec, checkout: after });
  assert.equal((await older).sha, before.stamp);
  assert.equal(current.sha, after.stamp);
  assert.ok(current.files.some((file) => file.path === 'saves/fresh.mjs'));
  assert.equal(readArchitecture(root).sha, after.stamp);
});

test('a read of one checkout does not hold up the read of another', async (t) => {
  const [one, other] = [repoOf(t), repoOf(t)];
  const gate = Promise.withResolvers();
  const held = async (cmd, args, options) => {
    if (args.includes('log')) {
      await gate.promise;
    }
    return exec(cmd, args, options);
  };
  const waiting = recordArchitecture({ root: one, exec: held, checkout: await checkoutNow(one) });
  const checkout = await checkoutNow(other);
  assert.equal((await recordArchitecture({ root: other, exec, checkout })).sha, checkout.stamp);
  gate.resolve();
  await waiting;
});
