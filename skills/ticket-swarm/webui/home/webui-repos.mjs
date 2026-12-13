// The repos the owner opened in the Web UI, and the way from one to another. One Web UI server serves one repo: to
// switch is to go to the server of the other repo, which is started when none runs. The list is a file in the home
// folder, so every server reads the same one.
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';

const WEBUI = path.resolve(import.meta.dirname, '..', '..', 'webui.mjs');
const MAX = 20;
const ALIVE_MS = 1500;
const START_MS = 45e3;
const POLL_MS = 300;
const GIT_MS = 10e3;

const fileOf = (home) => path.join(home, '.claude', 'swarm', 'repos.json');

/** Two spellings of one folder are one key: Windows does not tell `C:\Repo` from `c:\repo`. */
const keyOf = (root) => {
  const full = path.resolve(root);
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

/** The repos of the list, newest first: `{ root, port, openedAt }`. A folder that is gone is left out. */
export function readRepos(home) {
  try {
    const { repos } = JSON.parse(readFileSync(fileOf(home), 'utf8'));
    return Array.isArray(repos) ? repos.filter(valid) : [];
  } catch {
    return [];
  }
}

/** Puts `root`, served at `port`, first in the list. The Web UI calls it when it starts. */
export function noteRepo({ home, root, port, now = new Date() }) {
  const entry = { root: path.resolve(root), port, openedAt: now.toISOString() };
  const others = readRepos(home).filter((other) => keyOf(other.root) !== keyOf(root));
  const file = fileOf(home);
  mkdirSync(path.dirname(file), { recursive: true });
  // A rename is one step: another server never reads half a file.
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ repos: [entry, ...others].slice(0, MAX) }, null, 2)}\n`);
  renameSync(draft, file);
  return entry;
}

/** True when the Web UI at `port` answers and serves `root`. Another program may have the port by now. */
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

const urlOf = (entry) => `http://127.0.0.1:${entry.port}/`;

/**
 * The list for the menu: the repo of this server first, then the others, newest first. `running` says that a Web UI
 * serves the repo now.
 * @returns {Promise<{ root: string, name: string, current: boolean, running: boolean }[]>}
 */
export async function listRepos({ home, root, alive = isAlive }) {
  const others = readRepos(home).filter((entry) => keyOf(entry.root) !== keyOf(root));
  const states = await Promise.all(others.map((entry) => alive(entry)));
  return [row(path.resolve(root), true, true), ...others.map((entry, at) => row(entry.root, false, states[at]))];
}

/** The top folder of the git repo that holds `dir`; an `ActionError` when `dir` is no folder of a git repo. */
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
    throw new ActionError(`${asked} is not in a git repo. Run "git init" in it first.`);
  }
  return path.resolve(top);
}

const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The entry of `root` in the list once its Web UI answers; null when none does before `end`. */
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

/**
 * The address of the Web UI of the repo that holds `target`. A server that runs is used; else one is started on a free
 * port, apart from this server, so it lives on when this one ends.
 * @param {{ home: string, root: string, spawn?: Function, alive?: Function, ms?: number, poll?: number,
 *   top?: (dir: string) => Promise<string> }} context
 * @param {string} target a folder
 * @returns {Promise<{ url: string, root: string, started: boolean }>}
 */
export async function openRepo(context, target) {
  const { home, root, spawn = nodeSpawn, alive = isAlive, ms = START_MS, poll = POLL_MS, top = repoRootOf } = context;
  const wanted = await top(target);
  if (keyOf(wanted) === keyOf(root)) {
    throw new ActionError('This repo is open here.');
  }
  const known = readRepos(home).find((entry) => keyOf(entry.root) === keyOf(wanted));
  if (known && (await alive(known))) {
    return { url: urlOf(known), root: wanted, started: false };
  }
  const args = [WEBUI, '--root', wanted, '--port', '0', '--no-open'];
  // The folder of the new server is its own repo; this server's folder stays free to remove.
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
  return { url: urlOf(entry), root: wanted, started: true };
}

/** Takes `root` out of the list: its server ended. */
export function forgetRepo({ home, root }) {
  const kept = readRepos(home).filter((entry) => keyOf(entry.root) !== keyOf(root));
  const file = fileOf(home);
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ repos: kept }, null, 2)}\n`);
  renameSync(draft, file);
}

/** Asks the Web UI at `port` to end: its own page address is its origin, as for a click of its own page. */
async function askQuit({ port }) {
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/repos/quit`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(ALIVE_MS * 2),
  });
  if (!response.ok) {
    throw new ActionError('That Web UI does not end when asked: close its terminal instead.');
  }
}

/** True once the server of `entry` no longer answers; false when it still does at `end`. */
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

/**
 * Ends the Web UI of the repo `target`, by asking that server to close itself: no process is killed by its id. Only
 * a server of the list that answers for that same folder is asked, and never the server of this page.
 * @param {{ home: string, root: string, alive?: Function, quit?: Function, ms?: number, poll?: number }} context
 * @param {string} target the folder of a repo of the list
 * @returns {Promise<{ root: string, stopped: true }>}
 */
export async function stopRepo(context, target) {
  const { home, root, alive = isAlive, quit = askQuit, ms = 8000, poll = 100 } = context;
  if (keyOf(String(target ?? '')) === keyOf(root)) {
    throw new ActionError('This Web UI serves the page you are on. Close its terminal to end it.');
  }
  const entry = readRepos(home).find((other) => keyOf(other.root) === keyOf(String(target ?? '')));
  if (!entry) {
    throw new ActionError('That repo is not in the list.');
  }
  if (!(await alive(entry))) {
    forgetRepo({ home, root: entry.root });
    throw new ActionError(`${path.basename(entry.root)} is not running.`);
  }
  await quit(entry);
  if (!(await gone({ entry, alive, end: Date.now() + ms, poll }))) {
    throw new ActionError(`${path.basename(entry.root)} did not end in time.`);
  }
  forgetRepo({ home, root: entry.root });
  return { root: entry.root, stopped: true };
}

/** `POST /repos/stop` (`{ root }`): ends the Web UI of another repo. */
export const stopRoute =
  ({ root, home }) =>
  async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const body = await readBody(req);
      reply(res, 200, await stopRepo({ home, root }, body?.root));
    } catch (error) {
      reply(res, error instanceof ActionError ? 400 : (error.status ?? 500), { error: error.message });
    }
  };

/**
 * `POST /repos/quit`: this server ends. Only a Web UI that runs with a way to end (`quit`, from the command line)
 * has it, and only its own page may ask. The answer goes out first.
 */
export const quitRoute =
  ({ root, home, quit }) =>
  async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      forgetRepo({ home, root });
      reply(res, 200, { quitting: true });
      setImmediate(quit);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };

/** `GET /repos/here`: the repo of this server. Another server asks it, to know that this one still serves the repo. */
export const hereRoute =
  ({ root }) =>
  ({ res }) => {
    reply(res, 200, { root: path.resolve(root) });
  };

/** `GET /repos`: the list for the menu. */
export const reposRoute =
  ({ root, home }) =>
  async ({ res }) => {
    reply(res, 200, { repos: await listRepos({ home, root }) });
  };

/** `POST /repos/open` (`{ root }`): the address of the Web UI of that repo, started when none runs. */
export function openRoute({ root, home, spawn }) {
  /** The repos whose server starts now: a second press waits for the first. */
  const opening = new Map();
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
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
      reply(res, 200, await opening.get(key));
    } catch (error) {
      const status = error instanceof ActionError ? 400 : (error.status ?? 500);
      reply(res, status, { error: error.message });
    }
  };
}
