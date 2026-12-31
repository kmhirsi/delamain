import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { importGraph, staticFiles } from './webui-static.mjs';
import { startServer } from './webui-server.mjs';
import { parseHash } from '../v2/shell/router.mjs';
import { rawRequest } from '../../fixtures/raw-request.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'static-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const norm = (list) => list.map((f) => f.replace(/^\.\//u, '').replaceAll('\\', '/')).toSorted();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('staticFiles: body, strong etag and type', () => {
  const { dir, done } = tempDir();
  try {
    writeFileSync(path.join(dir, 'a.mjs'), 'export const a = 1;\n');
    const files = staticFiles(dir);
    const hit = files.get('a.mjs');
    assert.equal(String(hit.body), 'export const a = 1;\n');
    assert.match(hit.etag, /^"[^"]+"$/u);
    assert.ok(!hit.etag.startsWith('W/'));
    assert.match(hit.type, /javascript/u);
    assert.equal(files.get('a.mjs').etag, hit.etag);
    writeFileSync(path.join(dir, 'logo.svg'), '<svg></svg>\n');
    assert.equal(files.get('logo.svg').type, 'image/svg+xml');
  } finally {
    done();
  }
});

test('staticFiles: a changed file gets a new etag and new content', async () => {
  const { dir, done } = tempDir();
  try {
    const file = path.join(dir, 'a.mjs');
    writeFileSync(file, 'export const a = 1;\n');
    const files = staticFiles(dir);
    const before = files.get('a.mjs');
    writeFileSync(file, 'export const a = 2;\n');
    const future = new Date(Date.now() + 5000);
    utimesSync(file, future, future);
    const settle = async (left) => {
      const now = files.get('a.mjs');
      if (String(now.body) !== String(before.body) || left === 0) {
        return now;
      }
      await sleep(50);
      return settle(left - 1);
    };
    const after = await settle(40);
    assert.equal(String(after.body), 'export const a = 2;\n');
    assert.notEqual(after.etag, before.etag);
  } finally {
    done();
  }
});

test('importGraph: lists every module reached directly or transitively', () => {
  const sources = {
    'main.mjs': "import { a } from './a.mjs';\nimport './sub/b.mjs';\nexport { a };\n",
    'a.mjs': "import { c } from './sub/c.mjs';\nexport const a = c;\n",
    'sub/b.mjs': "import { c } from './c.mjs';\nexport const b = c;\n",
    'sub/c.mjs': 'export const c = 1;\n',
    'unused.mjs': 'export const u = 1;\n',
  };
  const graph = norm(importGraph('main.mjs', (file) => sources[file.replace(/^\.\//u, '')]));
  for (const want of ['a.mjs', 'sub/b.mjs', 'sub/c.mjs']) {
    assert.ok(graph.includes(want), `${want} in ${graph}`);
  }
  assert.ok(!graph.includes('unused.mjs'));
  assert.equal(new Set(graph).size, graph.length);
});

test('importGraph: survives an import cycle', () => {
  const sources = {
    'main.mjs': "import './x.mjs';\n",
    'x.mjs': "import './y.mjs';\n",
    'y.mjs': "import './x.mjs';\n",
  };
  const graph = norm(importGraph('main.mjs', (file) => sources[file.replace(/^\.\//u, '')]));
  assert.ok(graph.includes('x.mjs') && graph.includes('y.mjs'));
});

async function served(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'manifest-'));
  t.after(() => removeLater(root));
  const server = await startServer({ root, port: 0, exec: async () => ({ code: 0, out: '' }), home: root });
  t.after(() => server.close());
  return Object.assign((route) => fetch(new URL(route, server.url)), { port: new URL(server.url).port });
}

test('an address that cannot be read is refused, and the server lives on', async (t) => {
  const get = await served(t);
  assert.equal(await rawRequest(get.port, '//'), 400);
  assert.equal((await get('/v2/shell/app.webmanifest')).status, 200);
});

const pngSize = (bytes) => {
  assert.equal(bytes.toString('latin1', 1, 4), 'PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
};

test('the manifest is served with its type, and each icon with the size it states', async (t) => {
  const get = await served(t);
  const answer = await get('/v2/shell/app.webmanifest');
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('content-type'), 'application/manifest+json');
  const manifest = await answer.json();
  assert.equal(manifest.name, 'Delamain');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`).toSorted(), [
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
  ]);
  for await (const { src, sizes, type } of manifest.icons) {
    const icon = await get(src);
    assert.equal(icon.status, 200, src);
    assert.equal(icon.headers.get('content-type'), type);
    assert.equal(pngSize(Buffer.from(await icon.arrayBuffer())), sizes, src);
  }
});

test('the page links the manifest and an Apple icon of 180 px, with a theme colour for dark and for light', async (t) => {
  const get = await served(t);
  const html = await (await get('/')).text();
  const manifest = await get(/<link rel="manifest" href="(?<href>[^"]+)"/u.exec(html).groups.href);
  assert.equal(manifest.headers.get('content-type'), 'application/manifest+json');
  const apple = await get(/<link rel="apple-touch-icon"[^>]* href="(?<href>[^"]+)"/u.exec(html).groups.href);
  assert.equal(pngSize(Buffer.from(await apple.arrayBuffer())), '180x180');
  assert.match(html, /name="viewport"\s+content="[^"]*viewport-fit=cover/u);
  assert.match(html, /name="theme-color" media="\(prefers-color-scheme: dark\)"/u);
  assert.match(html, /name="theme-color" media="\(prefers-color-scheme: light\)"/u);
});

test('the start address of the icon opens Home, with no version in it', async (t) => {
  const get = await served(t);
  const { id, start_url: start, scope } = await (await get('/v2/shell/app.webmanifest')).json();
  assert.deepEqual([id, start, scope], ['/', '/', '/']);
  const page = await get(start);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache', 'an update of Delamain is there at the next start');
  assert.equal(parseHash('').view, 'home');
});

test('the page registers no service worker', () => {
  const dir = path.join(import.meta.dirname, '..', 'v2');
  const workers = readdirSync(dir, { recursive: true })
    .filter((name) => /\.(?:mjs|html)$/u.test(name) && !name.endsWith('.test.mjs'))
    .filter((name) => /serviceWorker/u.test(readFileSync(path.join(dir, name), 'utf8')));
  assert.deepEqual(workers, []);
});
