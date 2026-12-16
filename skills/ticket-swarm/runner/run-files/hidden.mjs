import { spawn } from 'node:child_process';
import path from 'node:path';

const HOST = path.join(import.meta.dirname, 'hidden-host.mjs');

export const HOST_PID_ENV = 'SWARM_HOST_PID';

export const INBOX_ENV = 'SWARM_INBOX';

export function hostFreeEnv(env = process.env) {
  const { [HOST_PID_ENV]: _pid, [INBOX_ENV]: _inbox, ...rest } = env;
  return rest;
}

export function ownHostPid(env = process.env, parent = process.ppid) {
  return Number(env[HOST_PID_ENV]) === parent ? parent : null;
}

export function hiddenSpawn(command, args, options) {
  return process.platform === 'win32'
    ? spawn(process.execPath, [HOST, command, ...args], { ...options, windowsHide: true })
    : spawn(command, args, options);
}

export function hostedSpawn(command, args, options) {
  return spawn(process.execPath, [HOST, command, ...args], { ...options, windowsHide: true });
}
