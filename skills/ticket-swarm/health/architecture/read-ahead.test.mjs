import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOne } from './architecture-uses.mjs';
import { loadParser } from './parser.mjs';
import { readAhead } from './read-ahead.mjs';

const files = [
  { path: 'a.mjs', text: "import { b } from './b.mjs';\nexport const a = b;\n" },
  { path: 'b.mjs', text: 'export const b = 1;\n' },
  { path: 'broken.mjs', text: 'export const = ;\n' },
  { path: 'main.go', text: 'package main\nimport "fmt"\nfunc Main() {}\n' },
];

void test('the readers beside the main thread read every file as the main thread does, in order', async () => {
  const parser = await loadParser();
  const many = Array.from({ length: 60 }, (_, i) => files.map((file) => ({ ...file, path: `d${i}/${file.path}` })));
  const all = many.flat();
  assert.deepEqual(
    await readAhead(all, { from: 1, readers: 2 }),
    all.map((file) => readOne(parser, file)),
  );
});

void test('a small set starts no reader', async () => {
  assert.equal(await readAhead(files), null);
});
