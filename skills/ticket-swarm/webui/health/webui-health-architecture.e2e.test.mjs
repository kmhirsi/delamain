import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { architectureCounts, readArchitecture } from '../../health/architecture-record.mjs';
import { lastQualityRecord } from '../../health/index.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { codebaseOf } from '../codebase/webui-codebase.mjs';
import { builder } from '../codebase/webui-codebase-thread.mjs';
import { healthSource } from './webui-health.mjs';

const QUIET_HEALTH = path.join(import.meta.dirname, '../..', 'fixtures', 'quiet-health.mjs');
const OPTIONS = { timeout: 120e3 };
const RECORD_MS = 90e3;

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

function healthOf(t, read) {
  const repo = makeArchitectureRepo();
  const source = healthSource(repo.root, { script: QUIET_HEALTH, ...(read && { read }) });
  t.after(async () => {
    await source.close();
    repo.cleanup();
  });
  return { root: repo.root, source };
}

function stallAfterEachTimer(t) {
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (...args) => {
    const timer = real(...args);
    const end = Date.now() + 20;
    while (Date.now() < end);
    return timer;
  });
}

async function recordOf(root) {
  const end = Date.now() + RECORD_MS;
  for await (const _ of loopWhile(() => !lastQualityRecord(root))) {
    assert.ok(Date.now() < end, 'Health wrote no quality record');
    await sleep(100);
  }
  return lastQualityRecord(root);
}

test('Health takes the counts of the map the server read, and reads no map itself', OPTIONS, async (t) => {
  const asked = [];
  const { root, source } = healthOf(t, async (given) => {
    asked.push(given);
    return { checkout: { stamp: 'checkout-of-server', head: 'a-head' }, counts: { issues: 0, thin: 77 } };
  });
  await source.health();
  const record = await recordOf(root);
  assert.deepEqual(asked, [root]);
  assert.deepEqual([record.sha, record.head, record.architecture.thin], ['checkout-of-server', 'a-head', 77]);
  assert.equal(readArchitecture(root), null);
});

test('when the read of the server dies, Health reads the map itself', OPTIONS, async (t) => {
  const { root, source } = healthOf(t, async () => {
    throw new Error('the worker exited with code 3');
  });
  await source.health();
  const record = await recordOf(root);
  const snapshot = readArchitecture(root);
  assert.equal(snapshot.sha, record.sha);
  assert.equal(record.architecture.thin, architectureCounts(snapshot).thin);
});

test('the page and Health opened at once have the same map', OPTIONS, async (t) => {
  const { root, source } = healthOf(t);
  const [snapshot] = await Promise.all([codebaseOf(root), source.health()]);
  const record = await recordOf(root);
  assert.equal(record.sha, snapshot.sha);
  assert.equal(readArchitecture(root).sha, snapshot.sha);
  const { issues, ...counts } = record.architecture;
  assert.equal(typeof issues, 'number');
  assert.deepEqual({ ...counts, issues: 0 }, architectureCounts(snapshot));
});

test('a read that dies for Health leaves the page free to read the map', OPTIONS, async (t) => {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const lost = builder.call('countCheckout', repo.root);
  await Promise.all([assert.rejects(lost, /the worker exited/u), builder.close()]);
  const snapshot = await codebaseOf(repo.root);
  assert.ok(snapshot.files.length > 0);
  assert.ok(existsSync(path.join(repo.root, '.claude', 'swarm', 'architecture.json')));
});

test('a server that closes does not wait for a read that hangs', OPTIONS, async (t) => {
  const asked = Promise.withResolvers();
  const { source } = healthOf(t, async () => {
    asked.resolve();
    return new Promise(() => {});
  });
  await source.health();
  await asked.promise;
  const start = Date.now();
  stallAfterEachTimer(t);
  await source.close();
  assert.ok(Date.now() - start < 30e3);
});
