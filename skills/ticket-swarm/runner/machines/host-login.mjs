import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { killTree } from '../run-files/proc.mjs';

const WINDOWS = process.platform === 'win32';
const SECRET = 'DELAMAIN_SSH_PASSWORD';
const HELPER = WINDOWS
  ? { name: 'ask.cmd', text: `@"${process.execPath}" -p "process.env.${SECRET}"\r\n` }
  : { name: 'ask.sh', text: `#!/bin/sh\nprintf '%s\\n' "$${SECRET}"\n` };

const COMMON = {
  StrictHostKeyChecking: 'accept-new',
  ConnectTimeout: '8',
  ServerAliveInterval: '15',
  ServerAliveCountMax: '4',
  ClearAllForwardings: 'yes',
  LogLevel: 'ERROR',
};
const BY_KEY = { BatchMode: 'yes' };
const BY_PASSWORD = {
  PreferredAuthentications: 'password,keyboard-interactive',
  PubkeyAuthentication: 'no',
  NumberOfPasswordPrompts: '1',
};

const OFF = /connection refused|timed out|no route|unreachable|connection reset|connection closed by/iu;
const NO_NAME = /could not resolve/iu;
const CHANGED = /host identification has changed|host key verification failed/iu;
const DENIED = /permission denied(?: \((?<ways>[^)]*)\))?/iu;

export function whyNot(text, { password }) {
  if (CHANGED.test(text)) {
    return { state: 'fail', why: 'It shows another SSH key than before. Check that it is the same computer.' };
  }
  const denied = DENIED.exec(text);
  if (denied) {
    const ways = denied.groups.ways ?? 'password';
    return /password|keyboard/u.test(ways)
      ? { state: 'ask', ask: 'login', wrong: Boolean(password) }
      : { state: 'fail', why: 'It takes SSH keys only, and none of yours opens it.' };
  }
  if (NO_NAME.test(text)) {
    return { state: 'fail', why: 'This address was not found.' };
  }
  return !text.trim() || OFF.test(text)
    ? { state: 'off' }
    : { state: 'fail', why: text.trim().split(/\r?\n/u).at(-1) || 'SSH stopped.' };
}

export function sshLogin({ host, port = 22, user, password, ssh = 'ssh' }) {
  const live = new Set();
  const set = { ...COMMON, ...(password ? BY_PASSWORD : BY_KEY) };
  const base = ['-T', '-p', String(port), ...Object.entries(set).flatMap(([k, v]) => ['-o', `${k}=${v}`]), '-l', user];
  const run = async (command, { input = '', onOut = () => {} } = {}) => {
    const folder = password ? mkdtempSync(path.join(tmpdir(), 'delamain-ask-')) : null;
    const env = hostFreeEnv(process.env);
    if (folder) {
      const helper = path.join(folder, HELPER.name);
      writeFileSync(helper, HELPER.text);
      chmodSync(helper, 0o700);
      Object.assign(env, {
        SSH_ASKPASS: helper,
        SSH_ASKPASS_REQUIRE: 'force',
        DISPLAY: env.DISPLAY ?? ':0',
        [SECRET]: password,
      });
    }
    const child = spawn(ssh, [...base, host, command], { env, windowsHide: true });
    live.add(child);
    const seen = { out: '', err: '' };
    child.stdout.setEncoding('utf8').on('data', (text) => {
      const clean = text.replaceAll('\0', '');
      seen.out = `${seen.out}${clean}`.slice(-50e3);
      onOut(clean);
    });
    child.stderr.setEncoding('utf8').on('data', (text) => {
      seen.err = `${seen.err}${text.replaceAll('\0', '')}`.slice(-50e3);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    const code = await new Promise((resolve) => {
      child.on('error', () => resolve(-1)).on('close', resolve);
    });
    live.delete(child);
    if (folder) {
      rmSync(folder, { recursive: true, force: true });
    }
    return { code, ...seen };
  };
  return {
    run,
    stop() {
      for (const child of live) {
        killTree(child);
      }
    },
  };
}
