import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { importGraph, staticFiles } from './webui-static.mjs';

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
