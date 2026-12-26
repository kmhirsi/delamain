import path from 'node:path';
import { commonDir } from '../commands/lockrecord.mjs';
import { readJson } from '../files.mjs';
import { gitAt } from './snapshot.mjs';
import { toolchain } from './toolchain.mjs';

const BOARD = 'docs/agents/board.json';

export const swarmHere = (cwd) => readJson(path.join(path.dirname(commonDir(cwd)), BOARD))?.swarm ?? {};

export async function swarmAt(cwd, sha) {
  try {
    return JSON.parse(await gitAt(cwd, ['show', `${sha}:${BOARD}`])).swarm ?? {};
  } catch {
    return swarmHere(cwd);
  }
}

export function namedEnv(names = [], env = process.env) {
  const set = names.filter((name) => /^[A-Za-z_]\w*$/u.test(name) && env[name] !== undefined);
  return Object.fromEntries(set.map((name) => [name, env[name]]));
}

export async function setupOf(cwd, sha, swarm) {
  return {
    install: swarm.install ?? '',
    share: swarm.shareDeps ?? null,
    env: namedEnv(swarm.machine?.env),
    ...(await toolchain(cwd, sha, swarm.machine)),
  };
}
