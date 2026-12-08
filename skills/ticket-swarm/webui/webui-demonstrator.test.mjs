// The demonstrator setting of the Web UI (#269): POST /settings { demonstrator } writes swarm.demonstrator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './webui-server.mjs';

function repo(t, swarm = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-demonstrator-'));
  const ends = [];
  t.after(async () => {
    for await (const end of ends.toReversed()) {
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
  return { root, config, ends, file };
}

const noSpawn = () => {
  throw new Error('no process is spawned for a setting');
};

void test('POST /settings { demonstrator } turns the demonstrator on and off; a non-boolean is a 400', async (t) => {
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
  const off = await post({ demonstrator: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(config().swarm.demonstrator, false);
  assert.equal(config().swarm.claudeBin, 'c');
  const on = await post({ demonstrator: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(config().swarm.demonstrator, true);
  const bad = ['yes', 1, null, {}];
  const refused = await Promise.all(bad.map((value) => post({ demonstrator: value })));
  for (const [i, reply] of refused.entries()) {
    assert.equal(reply.status, 400, `${JSON.stringify(bad[i])}: ${JSON.stringify(reply.body)}`);
  }
  assert.equal(config().swarm.demonstrator, true, 'a refused value writes nothing');
  assert.equal(config().repo, 'o/r');
});

void test('the route keeps the rest of the board config byte for byte', async (t) => {
  const { root, ends, file } = repo(t, { autoMerge: true });
  const before = readFileSync(file, 'utf8');
  const server = await startServer({ root, port: 0, spawn: noSpawn, kill: () => {}, home: root });
  ends.push(server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const response = await fetch(`${url}/settings`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ demonstrator: false }),
    signal: AbortSignal.timeout(10e3),
  });
  assert.equal(response.status, 200);
  const after = readFileSync(file, 'utf8');
  const parsed = JSON.parse(after);
  assert.equal(parsed.swarm.demonstrator, false);
  delete parsed.swarm.demonstrator;
  assert.deepEqual(parsed, JSON.parse(before), 'the other keys are unchanged');
  assert.match(after, /"autoMerge":\s*true/u, 'the text of the other keys is kept');
});
