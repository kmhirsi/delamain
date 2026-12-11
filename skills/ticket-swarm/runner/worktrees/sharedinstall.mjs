// One shared dependency install per hash of the key files, linked into the worktrees.
import { existsSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { SwarmAgents } from '../loop/agentrun.mjs';
import { depsHash, depsDir, depsMarker, isLink, removeDir, removeWorktree, takeLock } from './deps.mjs';
import { critical } from '../loop/errors.mjs';
import { sh, git, gitOk } from '../run-files/proc.mjs';

export class SwarmInstall extends SwarmAgents {
  /**
   * Link the worktree's dependency dirs to one install per hash of its key files.
   * The install runs once in a detached worktree at `.claude/worktrees/deps-<hash>`.
   * A worktree that holds a private install (`swarm.mjs deps`) keeps it while its key files are unchanged.
   */
  async ensureDeps(n, p) {
    if (!existsSync(path.join(p, '.git'))) {
      throw critical(`${p} is not a worktree`);
    }
    const h = depsHash(this.sw.shareDeps, p);
    const mark = depsMarker(p);
    const now = existsSync(mark) ? readFileSync(mark, 'utf8') : '';
    if (now === `private ${h}`) {
      return;
    }
    const cache = depsDir(this.root, h);
    if (
      now === `shared ${h}` &&
      this.sw.shareDeps.dirs.every((d) => !existsSync(path.join(cache, d)) || isLink(path.join(p, d)))
    ) {
      return;
    }
    if (git(p, 'status', '--porcelain', '--', ...this.sw.shareDeps.keys)) {
      throw critical(`${p}: dependency key files have uncommitted changes`);
    }
    await this.depsCache(n, h, git(p, 'rev-parse', 'HEAD'));
    for (const d of this.sw.shareDeps.dirs) {
      const target = path.join(cache, d);
      if (!existsSync(target)) {
        continue;
      }
      removeDir(path.join(p, d));
      symlinkSync(target, path.join(p, d), 'junction');
    }
    writeFileSync(mark, `shared ${h}`);
  }

  /** Build the shared install for hash `h` from commit `rev`, once. Concurrent callers wait on the same build. */
  async depsCache(n, h, rev) {
    this.depsJobs ??= new Map();
    if (existsSync(path.join(depsDir(this.root, h), '.swarm-deps-ok'))) {
      return;
    }
    if (!this.depsJobs.has(h)) {
      this.depsJobs.set(h, this.buildDeps(n, h, rev));
    }
    await this.depsJobs.get(h);
  }

  async buildDeps(n, h, rev) {
    const cache = depsDir(this.root, h);
    const lockFile = `${cache}.lock`;
    await takeLock(lockFile);
    try {
      if (existsSync(path.join(cache, '.swarm-deps-ok'))) {
        return;
      }
      if (!removeWorktree(this.root, null, cache)) {
        throw critical(`${cache} is incomplete and in use`);
      }
      gitOk(this.root, 'worktree', 'prune');
      git(this.root, 'worktree', 'add', '--detach', cache, rev);
      this.emit(`#${n} install shared deps ${h}`);
      const r = await sh(this.sw.install, [], { cwd: cache, shell: true, timeoutMs: 20 * 60e3 });
      if (r.code !== 0) {
        throw critical(`install failed in ${cache}: ${r.err.slice(-300)}`);
      }
      writeFileSync(path.join(cache, '.swarm-deps-ok'), rev);
    } finally {
      rmSync(lockFile, { force: true });
      this.depsJobs.delete(h);
    }
  }

  /** After a reset or merge: relink shared dependencies when the key files changed. */
  async relinkDeps(n, p) {
    if (this.sw.install && this.sw.shareDeps) {
      await this.ensureDeps(n, p);
    }
  }
}
