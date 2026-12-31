import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rawRequest } from '../../fixtures/raw-request.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startLauncher } from './webui-launcher.mjs';

async function launch(t, more = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'webui-launcher-'));
  mkdirSync(path.join(home, 'code'));
  const launcher = await startLauncher({ home, port: 0, ...more });
  t.after(async () => {
    await launcher.close();
    removeLater(home);
  });
  const at = (route) => new URL(route, launcher.url);
  const post = async (route, body, origin = at('/').origin) => {
    const response = await fetch(at(route), {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { home, at, post, launcher };
}

void test('outside a repo Delamain serves the projects page, with your folders from home', async (t) => {
  const { home, at } = await launch(t);
  const page = await fetch(at('/'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /projects-page\.mjs/u);
  assert.equal((await fetch(at('/v2/views/projects/projects.mjs'))).status, 200);
  assert.deepEqual(await (await fetch(at('/repos'))).json(), { repos: [] });
  const folders = await (await fetch(at('/repos/folders'))).json();
  assert.equal(folders.dir, home);
  assert.deepEqual(
    folders.folders.map((one) => one.name),
    ['code'],
  );
  assert.equal((await fetch(at('/setup'))).status, 404);
});

const noGit = async () => assert.fail('git ran');

void test('a press on another site makes no project', async (t) => {
  const { home, post } = await launch(t, { git: noGit });
  const { status } = await post('/repos/new', { parent: home, name: 'x' }, 'https://evil.example');
  assert.equal(status, 403);
});

void test('a project that fails gives its reason, and the next one can start', async (t) => {
  const answers = [new Error('git broke'), null];
  const git = async () => {
    const error = answers.shift();
    if (error) {
      throw error;
    }
  };
  const { home, post } = await launch(t, { git });
  assert.deepEqual(await post('/repos/new', { parent: home, name: 'one' }), {
    status: 500,
    body: { error: 'git broke' },
  });
  assert.deepEqual(await post('/repos/new', { parent: home, name: 'two' }), {
    status: 200,
    body: { root: path.join(home, 'two') },
  });
});

void test('a taken port moves the page to a free one', async (t) => {
  const { launcher } = await launch(t);
  const port = Number(new URL(launcher.url).port);
  const second = await launch(t, { port });
  assert.notEqual(second.launcher.url, launcher.url);
  assert.equal((await fetch(second.launcher.url)).status, 200);
});

test('an address that cannot be read is refused, and the launcher lives on', async (t) => {
  const { at } = await launch(t);
  assert.equal(await rawRequest(at('/').port, '//'), 400);
  assert.equal((await fetch(at('/'))).status, 200);
});
