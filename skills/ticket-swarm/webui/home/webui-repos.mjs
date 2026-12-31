import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';
import { isRemote } from '../server/webui-trust.mjs';

const WEBUI = path.resolve(import.meta.dirname, '..', '..', 'webui.mjs');
const MAX = 20;
const ALIVE_MS = 1500;
const START_MS = 45e3;
const POLL_MS = 100;
const GIT_MS = 10e3;
const FOLDER_MAX = 400;
const BY_NAME = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const DRIVES = 'CDEFGHIJKLMNOPQRSTUVWXYZ';

const fileOf = (home) => path.join(home, '.claude', 'swarm', 'repos.json');

const realOf = (full) => {
  try {
    return realpathSync.native(full);
  } catch {
    return full;
  }
};

export const keyOf = (root) => {
  const full = realOf(path.resolve(root));
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

const isFolder = (dir) => {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

const valid = (entry) => typeof entry?.root === 'string' && Number.isInteger(entry.port) && isFolder(entry.root);

export function readRepos(home) {
  try {
    const { repos } = JSON.parse(readFileSync(fileOf(home), 'utf8'));
    return Array.isArray(repos) ? repos.filter(valid) : [];
  } catch {
    return [];
  }
}

export function repoRoots({ home, root }) {
  const seen = new Set([keyOf(root)]);
  const others = readRepos(home).filter((entry) => !seen.has(keyOf(entry.root)) && seen.add(keyOf(entry.root)));
  return [path.resolve(root), ...others.map((entry) => path.resolve(entry.root))];
}

export function noteRepo({ home, root, port, now = new Date() }) {
  const entry = { root: path.resolve(root), port, openedAt: now.toISOString() };
  const others = readRepos(home).filter((other) => keyOf(other.root) !== keyOf(root));
  const file = fileOf(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ repos: [entry, ...others].slice(0, MAX) }, null, 2)}\n`);
  renameRetry(draft, file);
  return entry;
}

export async function isAlive({ root, port }) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/repos/here`, { signal: AbortSignal.timeout(ALIVE_MS) });
    const here = await response.json();
    return response.ok && typeof here?.root === 'string' && keyOf(here.root) === keyOf(root);
  } catch {
    return false;
  }
}

const row = (dir, current, running) => ({ root: dir, name: path.basename(dir), current, running });

export function addressOf({ entry, remote, claims, serves, machine }) {
  if (!remote) {
    return `http://127.0.0.1:${entry.port}/`;
  }
  const held = new Set(claims.filter((claim) => keyOf(claim.root) === keyOf(entry.root)).map((claim) => claim.port));
  const served = serves.find((one) => !one.funnel && held.has(one.port) && one.target === String(entry.port));
  if (!machine || !served) {
    return null;
  }
  return `https://${machine}${served.port === 443 ? '' : `:${served.port}`}/`;
}

export async function listRepos({ home, root, alive = isAlive }) {
  const others = readRepos(home).filter((entry) => root === null || keyOf(entry.root) !== keyOf(root));
  const states = await Promise.all(others.map((entry) => alive(entry)));
  const here = root === null ? [] : [row(path.resolve(root), true, true)];
  return [...here, ...others.map((entry, at) => row(entry.root, false, states[at]))];
}

export async function repoRootOf(dir) {
  const asked = String(dir ?? '').trim();
  if (asked === '' || !path.isAbsolute(asked)) {
    throw new ActionError('Give the full path of a folder, such as C:\\code\\my-app or /home/me/my-app.');
  }
  if (!isFolder(asked)) {
    throw new ActionError(`There is no folder at ${asked}.`);
  }
  const top = await new Promise((resolve) => {
    execFile(
      'git',
      ['-C', asked, 'rev-parse', '--show-toplevel'],
      { timeout: GIT_MS, windowsHide: true },
      (error, stdout) => resolve(error ? null : String(stdout).trim()),
    );
  });
  if (!top) {
    throw new ActionError(`${asked} is not in a git repo. Make it one first: Projects, Open a folder.`);
  }
  return path.resolve(top);
}

const exists = (file) => {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
};

const rootsOf = (platform) =>
  platform === 'win32' ? [...DRIVES].map((letter) => `${letter}:\\`).filter(isFolder) : ['/'];

export function listFolders({ root, home, platform = process.platform }, asked) {
  const text = String(asked ?? '').trim();
  if (text !== '' && !path.isAbsolute(text)) {
    throw new ActionError('Give the full path of a folder, such as C:\\code or /home/me/code.');
  }
  const dir = path.resolve(text || (root === null ? home : path.dirname(path.resolve(root))));
  if (!isFolder(dir)) {
    throw new ActionError(`There is no folder at ${dir}.`);
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new ActionError(`Delamain cannot read the folder ${dir}.`);
  }
  const folders = entries
    .filter((entry) => !entry.name.startsWith('.'))
    .map((entry) => ({ entry, full: path.join(dir, entry.name) }))
    .filter(({ entry, full }) => entry.isDirectory() || (entry.isSymbolicLink() && isFolder(full)))
    .map(({ entry, full }) => ({ name: entry.name, path: full }))
    .toSorted((a, b) => BY_NAME.compare(a.name, b.name));
  const parent = path.dirname(dir);
  return {
    dir,
    parent: parent === dir ? null : parent,
    repo: exists(path.join(dir, '.git')),
    home,
    roots: rootsOf(platform),
    folders: folders
      .slice(0, FOLDER_MAX)
      .map((folder) => Object.assign(folder, { repo: exists(path.join(folder.path, '.git')) })),
    more: Math.max(0, folders.length - FOLDER_MAX),
  };
}

export const foldersRoute =
  ({ root, home }) =>
  ({ res, url }) => {
    try {
      reply(res, 200, listFolders({ root, home }, url.searchParams.get('dir')));
    } catch (error) {
      reply(res, error instanceof ActionError ? 400 : 500, { error: error.message });
    }
  };

const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function awaitServer({ home, root, alive, end, poll }) {
  const entry = readRepos(home).find((other) => keyOf(other.root) === keyOf(root));
  if (entry && (await alive(entry))) {
    return entry;
  }
  if (Date.now() >= end) {
    return null;
  }
  await pause(poll);
  return awaitServer({ home, root, alive, end, poll });
}

export async function openRepo(context, target) {
  const { home, root, spawn = nodeSpawn, alive = isAlive, ms = START_MS, poll = POLL_MS, top = repoRootOf } = context;
  const wanted = await top(target);
  if (root !== null && keyOf(wanted) === keyOf(root)) {
    throw new ActionError('This repo is open here.');
  }
  const known = readRepos(home).find((entry) => keyOf(entry.root) === keyOf(wanted));
  if (known && (await alive(known))) {
    return { root: wanted, port: known.port, started: false };
  }
  const args = [WEBUI, '--root', wanted, '--port', '0', '--no-open'];
  const child = spawn(process.execPath, args, { cwd: wanted, detached: true, stdio: 'ignore', windowsHide: true });
  const failed = new Promise((resolve) => {
    child.once?.('error', (error) => resolve(error));
    child.once?.('exit', (code) => resolve(new Error(`its server ended with code ${code}`)));
  });
  child.unref?.();
  const entry = await Promise.race([awaitServer({ home, root: wanted, alive, end: Date.now() + ms, poll }), failed]);
  if (!entry || entry instanceof Error) {
    const why = entry instanceof Error ? entry.message : 'its server did not answer in time';
    throw new ActionError(`${path.basename(wanted)} did not open: ${why}.`);
  }
  return { root: wanted, port: entry.port, started: true };
}

async function askRemote({ port }) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/remote`, { signal: AbortSignal.timeout(ALIVE_MS) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function refusalOf(state) {
  if (state?.state === 'error') {
    return state.error?.words ?? 'Tailscale refused its address';
  }
  if (state?.state === 'setup') {
    return state.steps.find((step) => step.state === 'failed')?.words ?? 'Tailscale is not set up on the PC';
  }
  if (state?.on === false) {
    return state.error?.words ?? 'its Web UI does not take part in Remote control';
  }
  return null;
}

async function awaitAddress({ entry, reach, asked, end, poll }) {
  const [reached, state] = await Promise.all([reach(), asked(entry)]);
  const name = path.basename(entry.root);
  const why = reached?.failed ?? refusalOf(state);
  if (why) {
    throw new ActionError(`${name} has no address for this phone: ${why.replace(/\.$/u, '')}.`);
  }
  const url = state?.state === 'on' && reached ? addressOf({ entry, remote: true, ...reached }) : null;
  if (url) {
    return url;
  }
  if (Date.now() >= end) {
    throw new ActionError(`${name} is running, but its address for this phone was not ready in time.`);
  }
  await pause(poll);
  return awaitAddress({ entry, reach, asked, end, poll });
}

export function forgetRepo({ home, root }) {
  const kept = readRepos(home).filter((entry) => keyOf(entry.root) !== keyOf(root));
  const file = fileOf(home);
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ repos: kept }, null, 2)}\n`);
  renameRetry(draft, file);
}

const terminalOf = (remote) => (remote ? 'its terminal on the PC' : 'its terminal');

async function askQuit({ port }, { remote } = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/repos/quit`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(ALIVE_MS * 2),
  });
  if (!response.ok) {
    throw new ActionError(`That Web UI does not end when asked: close ${terminalOf(remote)} instead.`);
  }
}

async function gone({ entry, alive, end, poll }) {
  if (!(await alive(entry))) {
    return true;
  }
  if (Date.now() >= end) {
    return false;
  }
  await pause(poll);
  return gone({ entry, alive, end, poll });
}

export async function stopRepo(context, target) {
  const { home, root, remote = false, alive = isAlive, quit = askQuit, ms = 8000, poll = 100 } = context;
  if (root !== null && keyOf(String(target ?? '')) === keyOf(root)) {
    throw new ActionError(`This Web UI serves the page you are on. Close ${terminalOf(remote)} to end it.`);
  }
  const entry = readRepos(home).find((other) => keyOf(other.root) === keyOf(String(target ?? '')));
  if (!entry) {
    throw new ActionError('That repo is not in the list.');
  }
  if (!(await alive(entry))) {
    forgetRepo({ home, root: entry.root });
    throw new ActionError(`${path.basename(entry.root)} is not running.`);
  }
  await quit(entry, { remote });
  if (!(await gone({ entry, alive, end: Date.now() + ms, poll }))) {
    throw new ActionError(`${path.basename(entry.root)} did not end in time.`);
  }
  forgetRepo({ home, root: entry.root });
  return { root: entry.root, stopped: true };
}

export const stopRoute =
  ({ root, home }) =>
  async (req, res) => {
    try {
      guard(req);
      const body = await readBody(req);
      reply(res, 200, await stopRepo({ home, root, remote: isRemote(req) }, body?.root));
    } catch (error) {
      reply(res, error instanceof ActionError ? 400 : (error.status ?? 500), { error: error.message });
    }
  };

export const quitRoute =
  ({ root, home, quit }) =>
  async (req, res) => {
    try {
      guard(req);
      forgetRepo({ home, root });
      reply(res, 200, { quitting: true });
      setImmediate(quit);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };

export const hereRoute =
  ({ root }) =>
  ({ res }) => {
    reply(res, 200, { root: path.resolve(root) });
  };

export const reposRoute =
  ({ root, home }) =>
  async ({ res }) => {
    reply(res, 200, { repos: await listRepos({ home, root }) });
  };

export function openRoute({ root, home, spawn, reach, asked = askRemote, ms = START_MS, poll = POLL_MS }) {
  const opening = new Map();
  const urlFor = async (entry, remote) => {
    if (!remote) {
      return addressOf({ entry, remote });
    }
    if (!reach) {
      throw new ActionError('Remote control is not available in this Web UI.');
    }
    return awaitAddress({ entry, reach, asked, end: Date.now() + ms, poll });
  };
  return async (req, res) => {
    try {
      guard(req);
      const body = await readBody(req);
      const key = keyOf(String(body?.root ?? ''));
      if (!opening.has(key)) {
        const run = openRepo({ home, root, spawn }, body?.root);
        opening.set(key, run);
        void run.then(
          () => opening.delete(key),
          () => opening.delete(key),
        );
      }
      const opened = await opening.get(key);
      const url = await urlFor(opened, isRemote(req));
      reply(res, 200, { url, root: opened.root, started: opened.started });
    } catch (error) {
      const status = error instanceof ActionError ? 400 : (error.status ?? 500);
      reply(res, status, { error: error.message });
    }
  };
}
