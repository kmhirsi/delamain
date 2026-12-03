// `node hidden-host.mjs <command> [args]`: run the command on a hidden console (Windows, see `hidden.mjs`).
import { spawn } from 'node:child_process';
import { HOST_PID_ENV } from './hidden.mjs';

/** How long output may follow the end of the command: a process it left behind can hold the pipes open. */
const DRAIN_MS = 1000;

const [command, ...args] = process.argv.slice(2);
// Only pipes: with an inherited handle, Node gives the child no hidden console.
const env = { ...process.env, [HOST_PID_ENV]: String(process.pid) };
const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
child.stdout?.pipe(process.stdout);
child.stderr?.pipe(process.stderr);
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
  setTimeout(() => process.exit(), DRAIN_MS).unref();
});
