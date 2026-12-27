import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FORMULA, formulaOf, MANIFEST, manifestOf, tarballOf, writePackages } from './packages.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const read = (root, file) => readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
const BYTES = Buffer.from('a package');
const SHA = createHash('sha256').update(BYTES).digest('hex');

const missing = async () => ({ ok: false, status: 404 });

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-packages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

void test('the formula and the manifest in the repo are the ones the script writes', () => {
  const { version, hash } = JSON.parse(read(PKG_ROOT, MANIFEST));
  assert.equal(read(PKG_ROOT, FORMULA), formulaOf({ version, sha256: hash }));
  assert.equal(read(PKG_ROOT, MANIFEST), manifestOf({ version, sha256: hash }));
});

void test('a release writes both files with its version and the hash of its package', async (t) => {
  const root = tempRoot(t);
  const asked = [];
  const waits = [];
  const answers = [
    { ok: false, status: 404 },
    { ok: true, arrayBuffer: async () => BYTES },
  ];
  const get = async (url) => {
    asked.push(url);
    return answers.shift();
  };
  assert.equal(await writePackages({ version: '1.2.3', root, fetch: get, wait: async (ms) => waits.push(ms) }), SHA);
  assert.deepEqual(asked, [tarballOf('1.2.3'), tarballOf('1.2.3')]);
  assert.equal(waits.length, 1);
  assert.match(read(root, FORMULA), /delamain-1\.2\.3\.tgz"\n {2}sha256 "[0-9a-f]{64}"/u);
  assert.equal(JSON.parse(read(root, MANIFEST)).hash, SHA);
});

void test('a package that never appears on npm writes nothing and names the address', async (t) => {
  const root = tempRoot(t);
  await assert.rejects(writePackages({ version: '9.9.9', root, fetch: missing, wait: async () => {}, tries: 2 }), {
    message: `${tarballOf('9.9.9')}: 404`,
  });
  assert.throws(() => read(root, FORMULA), { code: 'ENOENT' });
});
