import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sh } from '../run-files/proc.mjs';
import { SETUP_FILE, setupScript } from './setup-script.mjs';

const PLACES = ['tailscale', String.raw`C:\Program Files\Tailscale\tailscale.exe`];
const MAC = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const RUNS_DOCKER = new Set(['windows', 'linux', 'macOS']);

async function tailscale(args, options = {}) {
  let last = null;
  for await (const bin of [...PLACES, MAC]) {
    last = await sh(bin, args, { timeoutMs: 20e3, ...options });
    if (last.code !== null && last.code >= 0 && !/ENOENT/u.test(last.err)) {
      return last;
    }
  }
  return last;
}

export function devicesIn(status) {
  const me = status?.Self?.UserID;
  return Object.values(status?.Peer ?? {})
    .filter((p) => p.UserID === me && RUNS_DOCKER.has(p.OS))
    .map((p) => ({
      name: String(p.DNSName ?? '').split('.')[0] || p.HostName,
      host: (p.TailscaleIPs ?? []).find((ip) => ip.includes('.')) ?? '',
      os: p.OS,
      online: p.Online === true,
    }))
    .filter((p) => p.host)
    .toSorted((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

export async function listDevices(run = tailscale) {
  const r = await run(['status', '--json']);
  try {
    return devicesIn(JSON.parse(r.out));
  } catch {
    return [];
  }
}

export async function sendSetup(machine, home, run = tailscale) {
  const folder = mkdtempSync(path.join(tmpdir(), 'delamain-setup-'));
  try {
    const file = path.join(folder, SETUP_FILE);
    writeFileSync(file, setupScript(home));
    const r = await run(['file', 'cp', file, `${machine.host}:`], { timeoutMs: 60e3 });
    return r.code === 0 ? null : r.err.trim().split(/\r?\n/u).at(-1) || 'Tailscale could not send it.';
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
