// The demonstrator setting of the Web UI (#269): POST /settings { demonstrator } writes swarm.demonstrator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settingsRepo, settingsServer } from '../../fixtures/webui-settings-harness.mjs';

const repo = (t, swarm) => settingsRepo(t, 'webui-demonstrator-', swarm);

void test('POST /settings { demonstrator } turns the demonstrator on and off; a non-boolean is a 400', async (t) => {
  const r = repo(t);
  const { post } = await settingsServer(r);
  const off = await post({ demonstrator: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(r.config().swarm.demonstrator, false);
  assert.equal(r.config().swarm.claudeBin, 'c');
  const on = await post({ demonstrator: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(r.config().swarm.demonstrator, true);
  const bad = ['yes', 1, null, {}];
  const refused = await Promise.all(bad.map((value) => post({ demonstrator: value })));
  for (const [i, reply] of refused.entries()) {
    assert.equal(reply.status, 400, `${JSON.stringify(bad[i])}: ${JSON.stringify(reply.body)}`);
  }
  assert.equal(r.config().swarm.demonstrator, true, 'a refused value writes nothing');
  assert.equal(r.config().repo, 'o/r');
});

void test('the route keeps the rest of the board config byte for byte', async (t) => {
  const r = repo(t, { autoMerge: true });
  const before = readFileSync(r.file, 'utf8');
  const { send } = await settingsServer(r);
  const response = await send({ demonstrator: false });
  assert.equal(response.status, 200);
  const after = readFileSync(r.file, 'utf8');
  const parsed = JSON.parse(after);
  assert.equal(parsed.swarm.demonstrator, false);
  delete parsed.swarm.demonstrator;
  assert.deepEqual(parsed, JSON.parse(before), 'the other keys are unchanged');
  assert.match(after, /"autoMerge":\s*true/u, 'the text of the other keys is kept');
});
