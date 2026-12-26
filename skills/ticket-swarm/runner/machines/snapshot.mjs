import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { gitOptions, sh } from '../run-files/proc.mjs';

const NAMED = {
  GIT_AUTHOR_NAME: 'delamain',
  GIT_AUTHOR_EMAIL: 'delamain@localhost',
  GIT_COMMITTER_NAME: 'delamain',
  GIT_COMMITTER_EMAIL: 'delamain@localhost',
};

export async function gitAt(cwd, args, env = {}) {
  const own = gitOptions(cwd).env ?? process.env;
  const r = await sh('git', args, { cwd, env: { ...hostFreeEnv(own), ...env }, timeoutMs: 10 * 60e3 });
  if (r.code !== 0) {
    throw new Error(`git ${args[0]}: ${r.err.trim().split(/\r?\n/u).at(-1) ?? r.code}`);
  }
  return r.out.trim();
}

export async function snapshot(cwd) {
  const head = await gitAt(cwd, ['rev-parse', 'HEAD']);
  if (!(await gitAt(cwd, ['status', '--porcelain', '--untracked-files=normal']))) {
    return head;
  }
  const folder = mkdtempSync(path.join(tmpdir(), 'delamain-index-'));
  try {
    const index = path.resolve(cwd, await gitAt(cwd, ['rev-parse', '--git-path', 'index']));
    const env = { GIT_INDEX_FILE: path.join(folder, 'index'), ...NAMED };
    if (existsSync(index)) {
      copyFileSync(index, env.GIT_INDEX_FILE);
    }
    const top = await gitAt(cwd, ['rev-parse', '--show-toplevel']);
    await gitAt(top, ['add', '-A'], env);
    const tree = await gitAt(top, ['write-tree'], env);
    return await gitAt(top, ['commit-tree', tree, '-p', head, '-m', 'work in progress'], env);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
