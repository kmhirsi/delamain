import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';
import { keyOf } from './webui-repos.mjs';

const GIT_MS = 60e3;
const CLONE_MS = 20 * 60e3;
const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,79}$/u;
const SHORT = /^(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)$/u;
const ADDRESS = /^(?:https?:\/\/|ssh:\/\/|git:\/\/|[\w.-]+@[\w.-]+:)\S+$/u;
const IGNORED = ['node_modules/', 'dist/', 'build/', '.venv/', '__pycache__/', 'target/', '.env', '.env.*', '*.log'];

const folderAt = (dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;

export function runGit(args, { cwd, timeout = GIT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, timeout, windowsHide: true, maxBuffer: 16 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (error, stdout, stderr) => {
        if (error) {
          reject(new ActionError(wordsOf(error, stderr)));
        } else {
          resolve(String(stdout));
        }
      },
    );
  });
}

function wordsOf(error, stderr) {
  if (error.code === 'ENOENT') {
    return 'git is not installed on this computer. Get it from https://git-scm.com, then try again.';
  }
  const said = String(stderr ?? '').trim() || error.message;
  if (/please tell me who you are|unable to auto-detect email/iu.test(said)) {
    return 'git does not know your name yet. Run git config --global user.name "Your Name" and git config --global user.email "you@example.com" in a terminal, then try again.';
  }
  return said.split('\n').slice(-4).join('\n');
}

function parentAt(asked) {
  const dir = String(asked ?? '').trim();
  if (!dir || !path.isAbsolute(dir)) {
    throw new ActionError('Give the full path of the folder to put it in, such as C:\\code or /home/me/code.');
  }
  if (!folderAt(dir)) {
    throw new ActionError(`There is no folder at ${dir}.`);
  }
  return path.resolve(dir);
}

function newFolder(parent, asked) {
  const name = String(asked ?? '').trim();
  if (!NAME.test(name) || name.endsWith('.')) {
    throw new ActionError('Give the project a name of letters, digits, spaces, dots or dashes.');
  }
  const root = path.join(parentAt(parent), name);
  if (existsSync(root) && (!folderAt(root) || readdirSync(root).length > 0)) {
    throw new ActionError(`${root} is there already, and it is not empty. Open it instead, or choose another name.`);
  }
  return { root, name };
}

async function firstCommit(root, message, git) {
  await git(['add', '-A'], { cwd: root });
  await git(['commit', '--allow-empty', '-m', message], { cwd: root });
}

export async function newProject({ parent, name: asked }, { git = runGit } = {}) {
  const { root, name } = newFolder(parent, asked);
  mkdirSync(root, { recursive: true });
  await git(['init', '-b', 'main'], { cwd: root });
  writeFileSync(path.join(root, 'README.md'), `# ${name}\n`);
  writeFileSync(path.join(root, '.gitignore'), `${IGNORED.join('\n')}\n`);
  await firstCommit(root, 'Start the project', git);
  return { root };
}

export function addressIn(asked) {
  const text = String(asked ?? '').trim();
  if (SHORT.test(text)) {
    return `https://github.com/${text.replace(/\.git$/u, '')}.git`;
  }
  if (!ADDRESS.test(text)) {
    throw new ActionError('Give an address such as https://github.com/owner/name, or just owner/name.');
  }
  return text;
}

export function nameIn(address) {
  const last = address.split(/[/:]/u).findLast(Boolean) ?? '';
  return last.replace(/\.git$/u, '');
}

export async function cloneProject({ parent, address: asked }, { git = runGit } = {}) {
  const address = addressIn(asked);
  const { root, name } = newFolder(parent, nameIn(address));
  await git(['clone', '--', address, name], { cwd: path.dirname(root), timeout: CLONE_MS });
  return { root };
}

function refuseBroad(root, home) {
  const key = keyOf(root);
  const above = home ? path.relative(root, home) : '..';
  if (path.dirname(root) === root || key === keyOf(home ?? '') || !above.startsWith('..')) {
    throw new ActionError(`${root} holds much more than one project. Choose the folder of the project itself.`);
  }
}

export async function makeRepo({ dir }, { git = runGit, home = null } = {}) {
  const root = parentAt(dir);
  refuseBroad(root, home);
  if (existsSync(path.join(root, '.git'))) {
    return { root };
  }
  await git(['init', '-b', 'main'], { cwd: root });
  if (!existsSync(path.join(root, '.gitignore'))) {
    writeFileSync(path.join(root, '.gitignore'), `${IGNORED.join('\n')}\n`);
  }
  await firstCommit(root, 'Start from the files of this folder', git);
  return { root };
}

function acting(work) {
  let busy = false;
  return async (req, res) => {
    try {
      guard(req);
      const body = (await readBody(req)) ?? {};
      if (busy) {
        throw new ActionError('Delamain still works on the last project. Wait for it to end.');
      }
      busy = true;
      try {
        reply(res, 200, await work(body));
      } finally {
        busy = false;
      }
    } catch (error) {
      reply(res, error instanceof ActionError ? 400 : (error.status ?? 500), { error: error.message });
    }
  };
}

export const projectRoutes = ({ home, git }) => ({
  '/repos/new': acting(async (body) => newProject(body, { git })),
  '/repos/clone': acting(async (body) => cloneProject(body, { git })),
  '/repos/init': acting(async (body) => makeRepo(body, { git, home })),
});
