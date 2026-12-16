import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { run } from '../../../update-gh-board/board.mjs';
import { branchName } from '../loop/base.mjs';
import { removeWorktree } from './deps.mjs';
import { critical } from '../loop/errors.mjs';
import { sh, git, gitOk, gitOptions, cleanWorktree } from '../run-files/proc.mjs';
import { SwarmInstall } from './sharedinstall.mjs';

const LOOP_ROLES = ['coder', 'tester', 'merge'];

export class SwarmWorktrees extends SwarmInstall {
  async ensureWorktrees(n, pipeline = this.pipelineOf(n)) {
    const roles = this.roles(n, pipeline);
    const fresh = [];
    for (const role of roles) {
      if (this.addWorktree(n, role)) {
        fresh.push(this.wt(n, role));
      }
    }
    if (!this.sw.install) {
      return;
    }
    if (this.sw.shareDeps) {
      for await (const role of roles) {
        await this.ensureDeps(n, this.wt(n, role));
      }
      return;
    }
    if (fresh.length > 0) {
      await this.installFresh(n, fresh);
    }
  }

  addWorktree(n, role) {
    const p = this.wt(n, role);
    const b = branchName(n, role);
    if (existsSync(path.join(p, '.git'))) {
      return false;
    }
    if (!removeWorktree(this.root, this.sw.shareDeps, p)) {
      throw critical(`${p} is a leftover folder in use`);
    }
    gitOk(this.root, 'worktree', 'prune');
    if (gitOk(this.root, 'rev-parse', '--verify', `refs/heads/${b}`)) {
      git(this.root, 'worktree', 'add', p, b);
      this.restoreWip(n, role, p);
    } else {
      git(this.root, 'worktree', 'add', p, '-b', b, this.baseOf(n));
    }
    return true;
  }

  async installFresh(n, fresh) {
    this.emit(`#${n} install in ${fresh.length} worktree(s)`);
    const rs = await Promise.all(
      fresh.map((p) => sh(this.sw.install, [], { cwd: p, shell: true, timeoutMs: 20 * 60e3 })),
    );
    const bad = rs.findIndex((r) => r.code !== 0);
    if (bad !== -1) {
      throw critical(`install failed in ${fresh[bad]}: ${rs[bad].err.slice(-300)}`);
    }
  }

  allRoles(n, pipeline = this.pipelineOf(n)) {
    return [...new Set([...LOOP_ROLES, ...this.roles(n, pipeline)])];
  }

  removeWorktrees(n, { branches, pipeline }) {
    for (const role of this.allRoles(n, pipeline)) {
      const p = this.wt(n, role);
      if (!removeWorktree(this.root, this.sw.shareDeps, p)) {
        this.emit(`#${n} could not remove ${p} (in use); gc retries`);
      }
      if (branches) {
        gitOk(this.root, 'branch', '-D', branchName(n, role));
      }
    }
    gitOk(this.root, 'worktree', 'prune');
  }

  restoreWip(n, role, p) {
    const ref = `refs/swarm/wip/${n}-${role}`;
    if (!gitOk(this.root, 'rev-parse', '--verify', ref)) {
      return;
    }
    if (git(this.root, 'rev-parse', `${ref}^`) !== git(p, 'rev-parse', 'HEAD')) {
      this.emit(`#${n} kept ${ref}: branch moved since it was saved`);
      return;
    }
    git(p, 'read-tree', '-m', '-u', ref);
    git(p, 'reset', '-q');
    git(this.root, 'update-ref', '-d', ref);
    this.emit(`#${n} restored uncommitted ${role} work from ${ref}`);
  }

  saveWip(n, pipeline = this.pipelineOf(n)) {
    const kept = [];
    for (const role of this.allRoles(n, pipeline)) {
      const p = this.wt(n, role);
      if (!existsSync(path.join(p, '.git')) || !git(p, 'status', '--porcelain')) {
        continue;
      }
      const ref = this.saveRoleWip(n, role, p);
      if (ref) {
        kept.push(ref);
      }
    }
    return kept;
  }

  saveCut(n, cwd) {
    if (!git(cwd, 'status', '--porcelain')) {
      return;
    }
    const ref = this.saveRoleWip(n, path.basename(cwd).replace(/^[pt]\d+-/u, ''), cwd);
    if (ref) {
      this.emit(`#${n} cut by the pause; a copy of its uncommitted work is at ${ref}`);
    }
  }

  commitWip(n, cwd) {
    if (!git(cwd, 'status', '--porcelain')) {
      return;
    }
    const role = path.basename(cwd).replace(/^t\d+-/u, '');
    const ref = this.saveRoleWip(n, role, cwd);
    if (!ref) {
      throw critical(`uncommitted work in ${cwd} could not be committed`);
    }
    git(cwd, 'update-ref', 'HEAD', ref);
    git(cwd, 'reset', '-q');
    git(this.root, 'update-ref', '-d', ref);
    this.emit(`#${n} uncommitted ${role} work committed on ${branchName(n, role)}`);
  }

  saveRoleWip(n, role, p) {
    const index = path.join(this.dir, `wip-${n}-${role}.index`);
    try {
      const env = { ...(gitOptions(p).env ?? process.env), GIT_INDEX_FILE: index };
      run('git', ['read-tree', 'HEAD'], { cwd: p, env });
      run('git', ['add', '-A'], { cwd: p, env });
      const tree = run('git', ['write-tree'], { cwd: p, env });
      const sha = run('git', ['commit-tree', tree, '-p', 'HEAD', '-m', `swarm wip #${n} ${role}`], { cwd: p, env });
      const ref = `refs/swarm/wip/${n}-${role}`;
      git(this.root, 'update-ref', ref, sha);
      return ref;
    } catch (error) {
      this.emit(
        `#${n} could not save uncommitted ${role} work: ${String(error.stderr || error.message).slice(0, 200)}`,
      );
      return null;
    } finally {
      rmSync(index, { force: true });
    }
  }

  prepare(n, p, tip) {
    const T = this.t(n);
    const keep =
      T.cut &&
      !gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD') &&
      Boolean(git(p, 'status', '--porcelain')) &&
      (T.rounds === 1 || gitOk(p, 'merge', '--ff-only', tip));
    if (keep) {
      return 'An earlier run was cut off. Its uncommitted work is in your worktree: check it, finish it, and commit after each few files.\n';
    }
    if (T.cut && T.heldRound === T.rounds) {
      gitOk(p, 'merge', '--ff-only', tip);
      return 'A pause cut this round. Keep the commits and edits in your worktree, commit them, and finish.\n';
    }
    cleanWorktree(p);
    if (T.rounds > 1) {
      git(p, 'reset', '--hard', tip);
    }
    return '';
  }

  reopen(n, workers) {
    const T = this.t(n);
    const int = this.intRole(n);
    const merge = this.wt(n, int);
    if (T.cut) {
      this.saveWip(n);
    }
    const pending = T.rounds > 0 && this.resumesAtMerge(n, merge, workers);
    if (pending || !T.cut || int === 'merge') {
      cleanWorktree(merge);
    }
    return pending;
  }

  resumesAtMerge(n, merge, workers) {
    const head = git(merge, 'rev-parse', 'HEAD');
    const t = this.t(n);
    return (
      t.reviewHead === head ||
      t.gateHead === head ||
      workers.some((r) => !gitOk(merge, 'merge-base', '--is-ancestor', branchName(n, r), 'HEAD'))
    );
  }
}
