import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { listenOn } from './webui-http.mjs';

const failing = (codes) => {
  const server = new EventEmitter();
  server.calls = 0;
  server.listen = (port, host, done) => {
    const code = codes[server.calls];
    server.calls += 1;
    queueMicrotask(() => (code ? server.emit('error', Object.assign(new Error(code), { code })) : done()));
  };
  return server;
};

void test('listenOn tries again when Windows has no socket buffer free (ENOBUFS), then listens', async () => {
  const server = failing(['ENOBUFS', 'ENOBUFS']);
  await listenOn(server, 0, '127.0.0.1', { waitMs: 1 });
  assert.equal(server.calls, 3);
  assert.equal(server.listenerCount('error'), 0);
});

void test('listenOn gives up on ENOBUFS after its tries', async () => {
  const server = failing(['ENOBUFS', 'ENOBUFS', 'ENOBUFS']);
  await assert.rejects(listenOn(server, 0, '127.0.0.1', { tries: 3, waitMs: 1 }), { code: 'ENOBUFS' });
  assert.equal(server.calls, 3);
});

void test('listenOn does not try again on any other error, such as a port in use', async () => {
  const server = failing(['EADDRINUSE']);
  await assert.rejects(listenOn(server, 0, '127.0.0.1', { waitMs: 1 }), { code: 'EADDRINUSE' });
  assert.equal(server.calls, 1);
});

void test('listenOn listens on a real port', async (t) => {
  const server = createServer();
  t.after(() => server.close());
  await listenOn(server, 0, '127.0.0.1');
  assert.ok(server.address().port > 0);
});
