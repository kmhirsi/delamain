// `node hidden-host.mjs <command> [args]`: run the command on a hidden console (Windows, see `hidden.mjs`).
import { spawn } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { HOST_PID_ENV, INBOX_ENV } from './hidden.mjs';

/** How long output may follow the end of the command: a process it left behind can hold the pipes open. */
const DRAIN_MS = 1000;
/** How often the inbox file is looked at for new lines. */
const INBOX_POLL_MS = 100;
/** The inbox line that ends the child's stdin instead of reaching it. */
const CLOSE_LINE = '{"swarm":"close"}';

const [command, ...args] = process.argv.slice(2);
const inbox = process.env[INBOX_ENV];
// Only pipes: with an inherited handle, Node gives the child no hidden console.
const env = { ...process.env, [HOST_PID_ENV]: String(process.pid) };
const child = spawn(command, args, {
  env,
  stdio: [inbox ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
child.stdout?.pipe(process.stdout);
child.stderr?.pipe(process.stderr);
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

let tail = null;
child.on('exit', (code) => {
  if (tail) {
    clearInterval(tail);
  }
  process.exitCode = code ?? 1;
  setTimeout(() => process.exit(), DRAIN_MS).unref();
});

if (inbox && child.stdin) {
  // The child may be gone while a write is under way.
  child.stdin.on('error', () => {});
  let offset = 0;
  let partial = Buffer.alloc(0);

  /** The bytes the inbox gained since the last look, or none while it does not exist. */
  const grown = () => {
    let size;
    try {
      size = statSync(inbox).size;
    } catch {
      return Buffer.alloc(0);
    }
    if (size <= offset) {
      return Buffer.alloc(0);
    }
    const buffer = Buffer.alloc(size - offset);
    const fd = openSync(inbox, 'r');
    try {
      const read = readSync(fd, buffer, 0, buffer.length, offset);
      offset += read;
      return buffer.subarray(0, read);
    } finally {
      closeSync(fd);
    }
  };

  const forward = () => {
    let data = Buffer.concat([partial, grown()]);
    let end = data.indexOf(10);
    while (end !== -1) {
      const line = data.subarray(0, end).toString('utf8').replace(/\r$/u, '');
      data = data.subarray(end + 1);
      if (line === CLOSE_LINE) {
        clearInterval(tail);
        child.stdin.end();
        partial = Buffer.alloc(0);
        return;
      }
      child.stdin.write(`${line}\n`);
      end = data.indexOf(10);
    }
    partial = data;
  };

  tail = setInterval(forward, INBOX_POLL_MS);
}
