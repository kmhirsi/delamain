import path from 'node:path';
import { hostFreeEnv, sh } from '../../runner/interface-processes.mjs';

const READ_MS = 60e3;
const SAID_LINES = 8;
const OWN_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'];
const SETTINGS = ['core.quotepath=off', 'color.ui=false', 'core.longpaths=true', 'advice.detachedHead=false'];

export class GitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GitError';
  }
}

export const refuse = (words) => {
  throw new GitError(words);
};

export const saidOf = ({ err, out }) =>
  `${err}\n${out}`
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line && !/^hint:|\r/u.test(line))
    .slice(-SAID_LINES)
    .join('\n')
    .slice(0, 900);

function envOf(more) {
  const own = hostFreeEnv(process.env);
  for (const name of OWN_ENV) {
    Reflect.deleteProperty(own, name);
  }
  return { ...own, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LITERAL_PATHSPECS: '1', ...more };
}

export async function run(cwd, args, { input, env = {}, timeoutMs = READ_MS } = {}) {
  const all = [...SETTINGS.flatMap((one) => ['-c', one]), ...args];
  return sh('git', all, { cwd, input, timeoutMs, env: envOf(env) });
}

export async function read(cwd, ...args) {
  const done = await run(cwd, args, { env: { GIT_OPTIONAL_LOCKS: '0' } });
  return done.code === 0 ? done.out : '';
}

export const line = async (cwd, ...args) => (await read(cwd, ...args)).trim();

export const rows = (text) => text.split(/\r?\n/u).filter(Boolean);

export async function must(cwd, args, options) {
  const done = await run(cwd, args, options);
  if (done.code !== 0) {
    refuse(done.timedOut ? 'git did not end in time.' : saidOf(done) || 'git refused, and said no reason.');
  }
  return done.out;
}

export const holds = async (cwd, ...args) => (await run(cwd, args)).code === 0;

export async function limited(items, most, work) {
  const out = Array.from({ length: items.length });
  let next = 0;
  const turn = async () => {
    if (next >= items.length) {
      return;
    }
    const at = next;
    next += 1;
    out[at] = await work(items[at], at);
    await turn();
  };
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, turn));
  return out;
}

export async function inTurn(items, work) {
  const out = [];
  for await (const item of items) {
    out.push(await work(item));
  }
  return out;
}

export const gitDirOf = async (cwd) => line(cwd, 'rev-parse', '--absolute-git-dir');

export const commonDirOf = async (cwd) => {
  const dir = await line(cwd, 'rev-parse', '--git-common-dir');
  return dir ? path.resolve(cwd, dir) : '';
};
