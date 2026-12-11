// The stale worktrees in the Web UI: the real server on a real repository, with a fake `gh`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { modelWhere as streamWhere } from '../../fixtures/event-stream.mjs';
import { staleRepo as repo } from '../../fixtures/stale-repo.mjs';
import { startServer } from './webui-server.mjs';

const KEEP = 'keep: unsaved work';

/** The first model of the event stream of p277 that passes `ok`, within `ms`. */
const modelWhere = (url, ok, ms) =>
  streamWhere(`${url}/events?key=p277`, ok, ms, (last) => JSON.stringify(last?.run?.worktrees));

/** Run the Web UI server of the repo, with the fake `gh` in this process and in its child processes. */
async function webui(t, r) {
  const before = { FAKE_GH: process.env.FAKE_GH, NODE_OPTIONS: process.env.NODE_OPTIONS };
  Object.assign(process.env, { FAKE_GH: r.env.FAKE_GH, NODE_OPTIONS: r.env.NODE_OPTIONS });
  await import(pathToFileURL(r.preload).href);
  const server = await startServer({ root: r.root, port: 0 });
  t.after(() => {
    server.close();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });
  return server.url.replace(/\/$/u, '');
}

const named = (model, name) => model.run?.worktrees.find((w) => w.name === name);

void test(
  'the Web UI marks the same worktrees, and Clean up runs gc and updates them',
  { timeout: 300e3 }, // the stale read is slow while the other end-to-end files run
  async (t) => {
    const r = repo(t);
    const url = await webui(t, r);
    const model = await modelWhere(url, (m) => named(m, 't5-coder')?.stale === true, 120e3);
    assert.ok(named(model, 't5-coder').reason);
    assert.equal(named(model, 'p277-catchup')?.stale, true);
    for (const name of ['t6-coder', 't7-coder']) {
      assert.equal(named(model, name).stale, false, name);
      assert.equal(named(model, name).reason, KEEP, name);
    }
    assert.equal(named(model, 't9-coder').stale, false);

    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'p277', action: 'gc', args: {} }),
    });
    assert.ok(response.ok, `status ${response.status}`);
    const after = await modelWhere(url, (m) => m.run && !named(m, 't5-coder') && !named(m, 'p277-catchup'), 120e3);
    assert.ok(named(after, 't6-coder'));
    assert.ok(existsSync(path.join(r.shared, 'keep.txt')), 'the shared install stays');
  },
);
