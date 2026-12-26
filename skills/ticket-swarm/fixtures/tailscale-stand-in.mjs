import { servesOf } from '../webui/server/webui-tailscale.mjs';
import { tailscaleGate } from './tailscale-gate.mjs';

const HOST = 'maple-desk.tailnet-example.ts.net';
const MACHINE = `${HOST}.`;
const PHONE = 'phone-pat.tailnet-example.ts.net.';
const PHONE_IP = '100.64.0.2';
const LAPTOP = 'laptop-pat.tailnet-example.ts.net.';
const OTHER = 'other-sam.tailnet-example.ts.net.';

const peer = (dns, os, userId, ip) => ({
  DNSName: dns,
  OS: os,
  UserID: userId,
  TailscaleIPs: [ip],
  Online: true,
});
const ok = (stdout) => ({ code: 0, stdout, stderr: '' });
const no = (stderr) => ({ code: 1, stdout: '', stderr });

export function tailscaleStandIn({
  login = 'pat@example.test',
  state = 'Running',
  https = true,
  phone = true,
  serves = [],
  proxy = false,
  keepHost = true,
} = {}) {
  let now = { state, https, phone };
  const calls = [];
  const entries = new Map();
  for (const serve of serves) {
    const target = typeof serve.target === 'number' ? `http://127.0.0.1:${serve.target}` : String(serve.target);
    entries.set(Number(serve.port), { target, funnel: serve.funnel === true });
  }

  const statusNow = () => {
    const Peer = {
      'nodekey:laptop': peer(LAPTOP, 'linux', 1, '100.64.0.3'),
      'nodekey:other': peer(OTHER, 'android', 2, '100.64.0.9'),
    };
    if (now.phone) Peer['nodekey:phone'] = peer(PHONE, 'iOS', 1, PHONE_IP);
    return {
      BackendState: now.state,
      Self: { DNSName: MACHINE, OS: 'windows', UserID: 1, TailscaleIPs: ['100.64.0.1'], Online: true },
      User: { 1: { LoginName: login, DisplayName: 'Pat Example' } },
      CertDomains: now.https ? [HOST] : [],
      Peer,
      ...(now.state === 'NeedsLogin' ? { AuthURL: 'https://login.tailscale.com/a/example' } : {}),
    };
  };

  const serveStatus = () => {
    const TCP = {};
    const Web = {};
    const AllowFunnel = {};
    for (const [port, entry] of entries) {
      const key = `${HOST}:${port}`;
      TCP[port] = { HTTPS: true };
      Web[key] = { Handlers: { '/': { Proxy: entry.target } } };
      if (entry.funnel) AllowFunnel[key] = true;
    }
    return { TCP, Web, AllowFunnel };
  };

  const run = async (args) => {
    calls.push([...args]);
    if (args[0] === 'status' && args[1] === '--json') return ok(JSON.stringify(statusNow()));
    if (args[0] === 'serve' && args[1] === 'status' && args[2] === '--json') {
      return ok(JSON.stringify(serveStatus()));
    }
    if (args[0] === 'serve' && args[1] === '--bg' && args[2]?.startsWith('--https=') && args[3]) {
      entries.set(Number(args[2].slice('--https='.length)), { target: args[3], funnel: false });
      return ok('');
    }
    if (args[0] === 'serve' && args[1]?.startsWith('--https=') && args[2] === 'off') {
      entries.delete(Number(args[1].slice('--https='.length)));
      return ok('');
    }
    return no('unknown command in the stand-in');
  };

  const known = {
    run,
    calls,
    funnel: (port) => {
      entries.get(port).funnel = true;
    },
    entries: () => servesOf(serveStatus()),
    change: (next) => {
      now = { ...now, ...next };
    },
  };
  if (!proxy) {
    return known;
  }
  const targetOf = (port) => entries.get(port)?.target ?? null;
  return { ...known, ...tailscaleGate({ host: HOST, targetOf, keepHost, caller: { login, ip: PHONE_IP } }) };
}
