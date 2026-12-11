// The auto merge setting of the Web UI (#45): POST /settings { autoMerge } writes swarm.autoMerge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noSpawn, settingsRepo, settingsServer } from '../../fixtures/webui-settings-harness.mjs';
import { orchestrators } from './webui-orch.mjs';

const repo = (t) => settingsRepo(t, 'webui-automerge-');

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
  const r = repo(t);
  const { post } = await settingsServer(r);
  const on = await post({ autoMerge: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.autoMerge, true);
  assert.equal(r.config().swarm.autoMerge, true);
  const off = await post({ autoMerge: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(r.config().swarm.autoMerge, false);
  const bad = await post({ autoMerge: 'yes' });
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
  assert.equal(r.config().swarm.autoMerge, false);
  assert.equal(r.config().repo, 'o/r');
});
