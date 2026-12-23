import { test } from 'node:test';
import assert from 'node:assert/strict';
import { architectureContext } from './codebase-context.mjs';

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('the whole repo is the part when nothing is selected', () => {
  const seen = architectureContext({ place: null, files: ['a.mjs'], query: {} });

  assert.equal(seen.title, 'Architecture: the whole repo');
  assert.equal(byId(seen, 'part').label, 'The whole repo');
  assert.deepEqual(byId(seen, 'files').files, ['a.mjs']);
  assert.deepEqual(byId(seen, 'lens').lines, []);
  assert.deepEqual(byId(seen, 'open').files, []);
});

test('a selected part names its place and its files', () => {
  const seen = architectureContext({
    place: { part: 'webui', area: 'shell' },
    files: ['x/a.mjs', 'x/b.mjs'],
    query: {},
  });

  assert.equal(byId(seen, 'part').label, 'The selected part');
  assert.equal(byId(seen, 'part').detail, 'webui / shell');
  assert.deepEqual(byId(seen, 'part').lines, ['The owner looks at webui / shell on the architecture map.']);
  assert.equal(byId(seen, 'files').detail, '2 files');
});

test('the open file and the lens get their own items and the open file is not named twice', () => {
  const seen = architectureContext({
    place: null,
    files: ['x/a.mjs', 'x/b.mjs'],
    query: { file: 'x/a.mjs', lens: 'quality' },
  });

  assert.equal(seen.title, 'Architecture: x/a.mjs');
  assert.deepEqual(byId(seen, 'open').files, ['x/a.mjs']);
  assert.deepEqual(byId(seen, 'files').files, ['x/b.mjs']);
  assert.deepEqual(byId(seen, 'lens').lines, ['The lens quality is on.']);
});

test('the files stay within 40 with the open file', () => {
  const files = Array.from({ length: 80 }, (_, i) => `f${i}.mjs`);
  const seen = architectureContext({ place: null, files, query: { file: 'z.mjs' } });

  assert.equal(byId(seen, 'files').files.length + byId(seen, 'open').files.length, 40);
});
