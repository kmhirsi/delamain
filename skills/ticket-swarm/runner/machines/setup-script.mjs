import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ensureKey } from './store.mjs';

export const SETUP_FILE = 'delamain-worker.sh';

const read = (name) =>
  readFileSync(path.join(import.meta.dirname, 'worker', name), 'utf8')
    .replaceAll('\r\n', '\n')
    .trimEnd();

export function setupScript(home) {
  const parts = {
    Dockerfile: read('Dockerfile'),
    'entry.sh': read('entry.sh'),
    'packages.sh': read('packages.sh'),
    key: ensureKey(home),
  };
  return `${read('setup.sh').replaceAll(/@@(?<name>[\w.]+)@@/gu, (_, name) => parts[name])}\n`;
}

const RUN = `bash ${SETUP_FILE}`;
const COMMANDS = {
  windows: `cd ~/Downloads; wsl ${RUN} always`,
  macOS: `cd ~/Downloads && ${RUN}`,
  linux: `sudo tailscale file get . ; ${RUN}`,
};

export const setupCommand = (os) => COMMANDS[os] ?? RUN;
