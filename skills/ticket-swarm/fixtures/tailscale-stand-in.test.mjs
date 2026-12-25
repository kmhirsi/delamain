import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { selfSigned } from './self-signed.mjs';
import { tailscaleStandIn } from './tailscale-stand-in.mjs';

const HOST = 'maple-desk.tailnet-example.ts.net';
const PORT = 8443;

const SPOOFED = {
  'tailscale-user-login': 'forged@example.test',
  'tailscale-user-name': 'Forged',
  'x-forwarded-for': '10.0.0.1',
  'x-forwarded-host': 'forged.example.test',
  'x-kept': 'yes',
};

async function echo(t) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body }));
    });
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  return server.address().port;
}

async function standInOf(t, options) {
  const target = await echo(t);
  const standIn = tailscaleStandIn({ proxy: true, ...options });
  t.after(() => standIn.close());
  await standIn.run(['serve', '--bg', `--https=${PORT}`, `http://127.0.0.1:${target}`]);
  return { standIn, target };
}

test('the certificate is for the host, and signed by its own key', () => {
  const made = new X509Certificate(selfSigned(HOST).cert);
  assert.equal(made.subjectAltName, `DNS:${HOST}`);
  assert.ok(made.verify(made.publicKey));
  assert.ok(Date.parse(made.validTo) > Date.now());
});

test('the address of a port is the one that Tailscale gives', () => {
  const standIn = tailscaleStandIn({ proxy: true });
  assert.equal(standIn.address(443), `https://${HOST}`);
  assert.equal(standIn.address(PORT), `https://${HOST}:${PORT}`);
  return standIn.close();
});

for (const keepHost of [true, false]) {
  test(`with the Host ${keepHost ? 'kept' : 'rewritten'}, the proxy sets the login and drops what the client sent`, async (t) => {
    const { standIn, target } = await standInOf(t, { keepHost });
    const answer = await standIn.ask(`${standIn.address(PORT)}/a?b=1`, { method: 'POST', headers: SPOOFED, body: 'hi' });
    const { method, url, headers, body } = JSON.parse(answer.text);
    assert.deepEqual([method, url, body], ['POST', '/a?b=1', 'hi']);
    assert.equal(headers.host, keepHost ? `${HOST}:${PORT}` : `127.0.0.1:${target}`);
    assert.equal(headers['tailscale-user-login'], 'pat@example.test');
    assert.equal(headers['tailscale-user-name'], undefined);
    assert.equal(headers['x-forwarded-for'], '100.64.0.2');
    assert.equal(headers['x-forwarded-host'], `${HOST}:${PORT}`);
    assert.equal(headers['x-kept'], 'yes');
  });
}

test('another caller comes with its own login, and a device with no login with none', async (t) => {
  const { standIn } = await standInOf(t);
  standIn.as({ login: 'sam@example.test', ip: '100.64.0.9' });
  const other = JSON.parse((await standIn.ask(standIn.address(PORT))).text);
  assert.equal(other.headers['tailscale-user-login'], 'sam@example.test');
  standIn.as({ login: null, ip: '100.64.0.9' });
  const tagged = JSON.parse((await standIn.ask(standIn.address(PORT), { headers: SPOOFED })).text);
  assert.equal(tagged.headers['tailscale-user-login'], undefined);
});

test('a port with no serve entry does not answer, also one that was taken off', async (t) => {
  const { standIn } = await standInOf(t);
  await assert.rejects(standIn.ask(standIn.address(443)));
  await standIn.run(['serve', `--https=${PORT}`, 'off']);
  await assert.rejects(standIn.ask(standIn.address(PORT)));
});

test('a change of the PC shows in the next status', async () => {
  const standIn = tailscaleStandIn({ state: 'NeedsLogin', https: false, phone: false });
  const status = async () => JSON.parse((await standIn.run(['status', '--json'])).stdout);
  assert.equal((await status()).BackendState, 'NeedsLogin');
  standIn.change({ state: 'Running', https: true, phone: true });
  const after = await status();
  assert.equal(after.BackendState, 'Running');
  assert.deepEqual(after.CertDomains, [HOST]);
  assert.ok(Object.values(after.Peer).some((peer) => peer.OS === 'iOS'));
});
