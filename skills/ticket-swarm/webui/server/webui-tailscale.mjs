import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const WIN_PATH = 'C:\\Program Files\\Tailscale\\tailscale.exe';
const MAC_PATH = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const OPERATOR = 'sudo tailscale set --operator=$USER';
const LINK = /https:\/\/login\.tailscale\.com\/[^\s'"<>)]+/;
const DENIED = /access denied|permission denied|--operator/i;
const WAIT_MS = 15_000;

export function remoteAllowed(env = process.env) {
  return env.DELAMAIN_REMOTE !== 'off' && !env.NODE_TEST_CONTEXT;
}

export function findTailscale({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const name = win ? 'tailscale.exe' : 'tailscale';
  const dirs = String(env.PATH ?? env.Path ?? '')
    .split(win ? ';' : ':')
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter(Boolean);
  for (const dir of dirs) {
    const file = p.join(dir, name);
    if (exists(file)) return file;
  }
  if (win && exists(WIN_PATH)) return WIN_PATH;
  if (platform === 'darwin' && exists(MAC_PATH)) return MAC_PATH;
  return null;
}

export function runWith(bin) {
  return (args, options = {}) =>
    new Promise((resolve) => {
      const ms = options.ms ?? WAIT_MS;
      let out = '';
      let err = '';
      let done = false;
      let timer = null;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(result);
      };
      const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      timer = setTimeout(() => {
        child.kill();
        finish({ code: 124, stdout: out, stderr: `${err}\nstopped after ${ms / 1000} s`.trim() });
      }, ms);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        out += chunk;
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        err += chunk;
      });
      child.on('error', (error) => finish({ code: -1, stdout: out, stderr: err || error.message }));
      child.on('close', (code) => finish({ code: code ?? -1, stdout: out, stderr: err }));
    });
}

const bare = (name) => (typeof name === 'string' ? name.replace(/\.$/, '') : null);

export function selfOf(status) {
  const s = status ?? {};
  const self = s.Self ?? null;
  const state = typeof s.BackendState === 'string' ? s.BackendState : 'Unknown';
  if (!self) {
    return { machine: null, login: null, https: false, tagged: false, state, peers: [] };
  }
  const login = s.User?.[self.UserID]?.LoginName ?? null;
  const https = Array.isArray(s.CertDomains) && s.CertDomains.length > 0;
  const tagged = Array.isArray(self.Tags) && self.Tags.length > 0;
  const peers = Object.values(s.Peer ?? {})
    .filter((peer) => peer && peer.UserID === self.UserID)
    .map((peer) => ({
      name: bare(peer.DNSName) ?? '',
      os: typeof peer.OS === 'string' ? peer.OS : '',
      ips: Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs : [],
    }));
  return {
    machine: bare(self.DNSName),
    login,
    https,
    tagged,
    state,
    peers,
  };
}

const isPhone = (peer) => /^(ios|android)$/i.test(peer.os);

const WAITS = {
  NeedsLogin: 'Sign in to Tailscale on this PC',
  NeedsMachineAuth: 'Approve this PC in your Tailscale admin console',
  Stopped: 'Tailscale is off on this PC. Turn it on.',
  Starting: 'Tailscale is starting on this PC',
};

export function stepsOf({ found, self }) {
  const steps = [];
  let blocked = false;
  const add = (id, check) => {
    if (blocked) {
      steps.push({ id: id.id, state: 'open', words: id.open });
      return;
    }
    const result = check();
    steps.push({ id: id.id, ...result });
    if (result.state !== 'done') blocked = true;
  };

  add(
    {
      id: 'installed',
      open: 'Install Tailscale on this PC',
    },
    () =>
      found
        ? { state: 'done', words: 'Tailscale is installed on this PC' }
        : {
            state: 'failed',
            words: 'Tailscale is not installed on this PC',
            link: 'https://tailscale.com/download',
          },
  );

  add(
    {
      id: 'signed-in',
      open: 'Sign in to Tailscale with your account',
    },
    () => {
      if (!self) {
        return { state: 'failed', words: 'Tailscale is not running on this PC', command: 'tailscale up' };
      }
      if (self.tagged) {
        return {
          state: 'failed',
          words: 'This PC has a tag, so it is a device, not your PC. Remove the tag in the admin console.',
          link: 'https://login.tailscale.com/admin/machines',
        };
      }
      if (self.state !== 'Running') {
        return {
          state: 'failed',
          words: WAITS[self.state] ?? 'Tailscale is not connected on this PC. Sign in and turn it on.',
          command: 'tailscale up',
        };
      }
      if (!self.login) {
        return { state: 'failed', words: 'No account is signed in on this PC', command: 'tailscale up' };
      }
      return { state: 'done', words: `Signed in as ${self.login}` };
    },
  );

  add(
    {
      id: 'https',
      open: 'Turn on HTTPS certificates for your tailnet',
    },
    () =>
      self?.https
        ? { state: 'done', words: 'HTTPS certificates are on' }
        : {
            state: 'failed',
            words: 'Turn on HTTPS certificates in the admin console',
            link: 'https://login.tailscale.com/admin/dns',
          },
  );

  add(
    {
      id: 'phone',
      open: 'Add your phone with the same account',
    },
    () =>
      self?.peers?.some(isPhone)
        ? { state: 'done', words: 'A phone is signed in with the same account' }
        : {
            state: 'failed',
            words: 'Install Tailscale on your phone and sign in with the same account',
            link: 'https://tailscale.com/download',
          },
  );

  return steps;
}

export function servesOf(status) {
  const web = status?.Web ?? {};
  const allow = status?.AllowFunnel ?? {};
  const out = [];
  for (const [key, entry] of Object.entries(web)) {
    const port = Number(key.slice(key.lastIndexOf(':') + 1));
    if (!Number.isInteger(port)) continue;
    const proxy = Object.values(entry?.Handlers ?? {})
      .map((handler) => handler?.Proxy)
      .find((value) => typeof value === 'string');
    const target = proxy?.match(/:(\d+)\/?$/u)?.[1] ?? '';
    out.push({ port, target, funnel: allow[key] === true });
  }
  return out.toSorted((a, b) => a.port - b.port);
}

export async function readStatus(run) {
  const r = await run(['status', '--json']);
  if (r.code !== 0) return null;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

export async function readServes(run) {
  const r = await run(['serve', 'status', '--json']);
  if (r.code !== 0) return [];
  try {
    return servesOf(JSON.parse(r.stdout));
  } catch {
    return [];
  }
}

const validPort = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;
const BAD_PORT = 'The port must be a whole number from 1 to 65535';

function failOf(r, fallback) {
  const said = `${r.stdout}\n${r.stderr}`;
  const link = said.match(LINK)?.[0];
  if (link) {
    return { ok: false, error: 'Open the link to sign in or turn on HTTPS, then try again', link };
  }
  if (DENIED.test(said)) {
    return { ok: false, error: 'This user has no rights to change Tailscale serve', command: OPERATOR };
  }
  return { ok: false, error: r.stderr.trim() || r.stdout.trim() || fallback };
}

export async function serveOn({ run, port, target }) {
  if (!validPort(port) || !validPort(target)) return { ok: false, error: BAD_PORT };
  const r = await run(['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${target}`], { ms: WAIT_MS });
  if (r.code === 0) return { ok: true };
  return failOf(r, `tailscale stopped with code ${r.code}`);
}

export async function serveOff({ run, port }) {
  if (!validPort(port)) return { ok: false, error: BAD_PORT };
  const r = await run(['serve', `--https=${port}`, 'off'], { ms: WAIT_MS });
  if (r.code === 0) return { ok: true };
  return failOf(r, `tailscale stopped with code ${r.code}`);
}
