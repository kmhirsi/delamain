// A detached start that shows no terminal window on Windows.
import { spawn } from 'node:child_process';
import path from 'node:path';

const HOST = path.join(import.meta.dirname, 'hidden-host.mjs');

/** The variable in which the hidden host gives its pid to the program it runs. */
export const HOST_PID_ENV = 'SWARM_HOST_PID';

/** The variable that gives the hidden host an inbox file: its lines become the stdin of the program it runs. */
export const INBOX_ENV = 'SWARM_INBOX';

/**
 * `env` without the variables of the hidden host. They belong only to the host's own child: a command that the
 * child starts (a check, an agent, a test) must not read the host's inbox or take the host for its own.
 */
export function hostFreeEnv(env = process.env) {
  const { [HOST_PID_ENV]: _pid, [INBOX_ENV]: _inbox, ...rest } = env;
  return rest;
}

/**
 * The pid of the hidden host that runs this process, or null. The processes further below inherit the variable,
 * so it counts only in the host's own child.
 */
export function ownHostPid(env = process.env, parent = process.ppid) {
  return Number(env[HOST_PID_ENV]) === parent ? parent : null;
}

/**
 * `spawn` for a detached program. On Windows a detached process has no console, so each console program it starts
 * opens a window. There `hidden-host.mjs` is the detached process, and it runs the program on a hidden console
 * that every process below inherits. The pid is the one of the host: ending it ends the program, not the
 * processes the program started.
 */
export function hiddenSpawn(command, args, options) {
  return process.platform === 'win32'
    ? spawn(process.execPath, [HOST, command, ...args], { ...options, windowsHide: true })
    : spawn(command, args, options);
}

/** `hiddenSpawn` that goes through the host on every platform, for a program that reads an inbox (`INBOX_ENV`). */
export function hostedSpawn(command, args, options) {
  return spawn(process.execPath, [HOST, command, ...args], { ...options, windowsHide: true });
}
