import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { sh } from '../run-files/proc.mjs';
import { keyFile, machinesHome } from './store.mjs';

const CODE = readFileSync(path.join(import.meta.dirname, 'worker', 'worker.mjs'), 'utf8').replaceAll('\r\n', '\n');
const FILE = `/work/bin/worker-${createHash('sha1').update(CODE).digest('hex').slice(0, 12)}.mjs`;
const slashed = (file) => file.replaceAll('\\', '/');

export class MachineError extends Error {
  constructor(message, cause) {
    super(message, cause);
    this.name = 'MachineError';
  }
}

const address = (machine) => (machine.port === 22 ? machine.host : `[${machine.host}]:${machine.port}`);

const ED25519 = /^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z\d+/]{43}$/u;

export async function scanKey(machine) {
  const args = ['-T', '5', '-t', 'ed25519', '-p', String(machine.port), machine.host];
  const r = await sh('ssh-keyscan', args, { timeoutMs: 15e3 });
  const start = `${address(machine)} ssh-ed25519 `.toLowerCase();
  const lines = r.out.split('\n').filter((line) => line.toLowerCase().startsWith(start));
  return lines.map((line) => line.slice(start.length).trimEnd()).find((key) => ED25519.test(key)) ?? null;
}

function options(machine, home) {
  const known = path.join(machinesHome(home), `known-${machine.id}`);
  writeFileSync(known, `${address(machine)} ssh-ed25519 ${machine.hostKey}\n`);
  const set = {
    UserKnownHostsFile: `"${slashed(known)}"`,
    GlobalKnownHostsFile: 'none',
    HostKeyAlgorithms: 'ssh-ed25519',
    StrictHostKeyChecking: 'yes',
    IdentitiesOnly: 'yes',
    BatchMode: 'yes',
    ConnectTimeout: '6',
    ServerAliveInterval: '10',
    ServerAliveCountMax: '3',
    LogLevel: 'ERROR',
  };
  return ['-F', 'none', '-i', slashed(keyFile(home)), ...Object.entries(set).flatMap(([k, v]) => ['-o', `${k}=${v}`])];
}

const words = (args) => `node ${FILE} ${args.join(' ')}`;
const quoted = (args) => args.map((a) => (/[\s"]/u.test(a) ? `'${a}'` : a)).join(' ');

export function sshDial(machine, home) {
  const base = options(machine, home);
  const target = `worker@${machine.host}`;
  const line = (command) => [...base, '-p', String(machine.port), target, command];
  const ssh = async (command, input) => await sh('ssh', line(command), { input, timeoutMs: 60e3 });
  const call = async (args, input) => {
    let r = await ssh(`test -f ${FILE} && ${words(args)}`, input);
    if (r.code === 1 && !r.out && !r.err) {
      await ssh(`mkdir -p /work/bin && cat > ${FILE}.new && mv ${FILE}.new ${FILE}`, CODE);
      r = await ssh(words(args), input);
    }
    if (r.code !== 0) {
      const why = r.err.trim().split(/\r?\n/u).at(-1);
      throw new MachineError(r.code === 255 || r.timedOut ? `It does not answer. ${why ?? ''}`.trim() : why);
    }
    return r.out.trim();
  };
  return {
    call,
    follow: (args) =>
      spawn('ssh', line(words(args)), {
        stdio: ['ignore', 'pipe', 'inherit'],
        windowsHide: true,
        env: hostFreeEnv(process.env),
      }),
    push: (repo) => ({
      url: `ssh://${target}:${machine.port}/work/repos/${repo}.git`,
      env: { GIT_SSH_COMMAND: `ssh ${quoted(base)}`, GIT_SSH_VARIANT: 'ssh' },
    }),
  };
}
