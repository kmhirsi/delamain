import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { tailscaleGate } from './tailscale-gate.mjs';

test('a connection that is refused and then reset does not end the process', async (t) => {
  const gate = tailscaleGate({ host: 'desk.example.ts.net', targetOf: () => null, caller: { ip: '100.64.0.2' } });
  t.after(() => gate.close());
  const { port } = new URL(await gate.ready);
  const resets = Array.from({ length: 5 }, async () => {
    const socket = connect({ port: Number(port), host: '127.0.0.1', allowHalfOpen: true });
    socket.write('CONNECT desk.example.ts.net:8443 HTTP/1.1\r\nHost: desk.example.ts.net:8443\r\n\r\n');
    const [answer] = await once(socket, 'data');
    socket.resetAndDestroy();
    return String(answer);
  });
  for (const answer of await Promise.all(resets)) {
    assert.match(answer, /^HTTP\/1\.1 502/u);
  }
  await sleep(100);
});
