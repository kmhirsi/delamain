import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { keyOf, openStore, readStore } from './store.mjs';

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'tape-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a body is stored once, whatever the number of answers that have it', async (t) => {
  const dir = folder(t);
  const store = await openStore(dir);
  for (const url of ['/a', '/b', '/c']) {
    store.add({ kind: 'answer', method: 'GET', url }, { body: Buffer.from('same') });
  }
  store.add({ kind: 'answer', method: 'POST', url: '/d' }, { sent: Buffer.from('{}'), body: Buffer.from('{}') });
  await store.flush();
  assert.equal(store.failures(), 0);
  assert.equal(readdirSync(path.join(dir, 'bodies')).length, 2);
  const read = await readStore(dir);
  assert.equal(read.lines.length, 5);
  assert.equal(read.body(read.lines.find((line) => line.url === '/a').body).toString(), 'same');
});

test('a tape goes on after a stop, on the clock of its first start, past a line cut in the middle', async (t) => {
  const dir = folder(t);
  const first = await openStore(dir, { now: () => 1000 });
  first.add({ kind: 'mark', name: 'one' });
  await first.flush();
  appendFileSync(path.join(dir, 'tape.jsonl'), '{"t":3,"kind":"ans');
  const second = await openStore(dir, { now: () => 61_000 });
  assert.equal(second.began, 1000);
  assert.equal(second.earlier.length, 2);
  assert.equal(second.add({ kind: 'mark', name: 'two' }), 60_000);
  await second.flush();
  const read = await readStore(dir);
  assert.equal(read.broken, 1);
  assert.deepEqual(
    read.lines.filter((line) => line.kind === 'mark').map((line) => [line.name, line.t]),
    [
      ['one', 0],
      ['two', 60_000],
    ],
  );
});

test('a write that fails is counted and told, and the tape goes on', async (t) => {
  const dir = folder(t);
  const told = [];
  const store = await openStore(dir, { fail: (error) => told.push(error.message) });
  await store.flush();
  rmSync(path.join(dir, 'bodies'), { recursive: true });
  store.add({ kind: 'answer', url: '/a' }, { body: Buffer.from('lost') });
  store.add({ kind: 'mark', name: 'after' });
  await store.flush();
  assert.equal(store.failures(), 1);
  assert.match(told[0], /missed a line/u);
  assert.equal((await readStore(dir)).lines.at(-1).name, 'after');
});

test('a folder with no tape is an error', async (t) => {
  await assert.rejects(readStore(folder(t)), /No tape in/u);
});

test('the key of an address does not depend on the order or the form of its query', () => {
  assert.equal(keyOf('/ticket?n=14&key=p%2012'), keyOf('/ticket?key=p+12&n=14'));
  assert.notEqual(keyOf('/ticket?n=14'), keyOf('/ticket?n=15'));
  assert.equal(keyOf('/x.png?at=3&id=1', ['at']), '/x.png?id=1');
});
