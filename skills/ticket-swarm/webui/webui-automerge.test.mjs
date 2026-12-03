// The auto merge setting of the Web UI (#45): POST /settings { autoMerge } writes swarm.autoMerge.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { orchestrators } from './webui-orch.mjs';
import { startServer } from './webui-server.mjs';

function repo(t, swarm = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-automerge-'));
  const ends = [];
  t.after(async () => {
    for (const end of ends.toReversed()) {
      await end();
    }
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const file = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ repo: 'o/r', swarm: { claudeBin: 'c', ...swarm } }, null, 2));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const config = () => JSON.parse(readFileSync(file, 'utf8'));
  return { root, config, ends };
}

const noSpawn = () => {
  throw new Error('no process is spawned for a setting');
};

void test('the orchestrators read and switch swarm.autoMerge of the board config', (t) => {
  const { root, config } = repo(t);
  const orch = orchestrators({ root, home: root, spawn: noSpawn, kill: () => {}, changed: () => {} });
  assert.equal(orch.autoMerge(), false, 'off by default');
  orch.setAutoMerge(true);
  assert.equal(orch.autoMerge(), true);
  assert.equal(config().swarm.autoMerge, true);
  assert.equal(config().swarm.claudeBin, 'c');
  orch.setAutoMerge(false);
  assert.equal(orch.autoMerge(), false);
  assert.throws(() => orch.setAutoMerge('on'));
  assert.equal(config().swarm.autoMerge, false);
});

void test('POST /settings { autoMerge } turns auto merge on and off; other values are refused', async (t) => {
  const { root, config, ends } = repo(t);
  const server = await startServer({ root, port: 0, spawn: noSpawn, kill: () => {}, home: root });
  ends.push(server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (body) => {
    const response = await fetch(`${url}/settings`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: response.status, body: await response.json() };
  };
  const on = await post({ autoMerge: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.autoMerge, true);
  assert.equal(config().swarm.autoMerge, true);
  const off = await post({ autoMerge: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(config().swarm.autoMerge, false);
  const bad = await post({ autoMerge: 'yes' });
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
  assert.equal(config().swarm.autoMerge, false);
  assert.equal(config().repo, 'o/r');
});
