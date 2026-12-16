import { branchName } from '../loop/base.mjs';
import { critical } from '../loop/errors.mjs';
import { SwarmGates } from './gates.mjs';
import { git, gitOk, cleanWorktree } from '../run-files/proc.mjs';
import { MERGE_SCHEMA } from '../loop/schemas.mjs';

export class SwarmMerge extends SwarmGates {
  async mergeBranch({ n, tier, issue, ref, side }) {
    const p = this.wt(n, this.intRole(n));
    if (gitOk(p, 'merge', '--no-ff', '--no-edit', ref)) {
      return;
    }
    if (!gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
      cleanWorktree(p);
      throw critical(`merge of ${ref} did not start`);
    }
    const files = git(p, 'diff', '--name-only', '--diff-filter=U').split(/\r?\n/u).filter(Boolean);
    let why = `stopped on conflicts in: ${files.join(', ')}`;
    if (
      side !== 'base' &&
      !SwarmMerge.baseChanged(p, [this.baseOf(n), ref], files) &&
      files.every((f) => SwarmMerge.takeSide(p, f, this.ownerOf(n, f) === side))
    ) {
      try {
        git(p, 'commit', '--no-edit');
        return;
      } catch (error) {
        why = `was refused by the commit hook:\n${`${error.stdout ?? ''}${error.stderr ?? ''}`.slice(-1500)}`;
      }
    }
    const into = branchName(n, this.intRole(n));
    const extra = `Task: the merge of ${ref} into ${into} is in progress and ${why}
Finish it: keep the ticket's intent and the other side's changes, make the repo's commit hooks pass, stage the paths, and commit with git commit --no-edit. If you cannot, run git merge --abort and report resolved=false.`;
    const prompt = this.facts({ n, issue, role: 'merge', tier, extra });
    const step = this.t(n).step ?? null;
    this.setStep(n, 'merger');
    const out = await this.agent({ role: 'swarm-merger', n, cwd: p, tier, prompt, schema: MERGE_SCHEMA });
    this.setStep(n, step);
    if (out.resolved && !gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
      return;
    }
    cleanWorktree(p);
    throw critical(`merge of ${ref} ${why.split('\n')[0]}: ${out.summary}`);
  }

  static baseChanged(p, [base, ref], files) {
    const fork = git(p, 'merge-base', ref, base).trim();
    return git(p, 'diff', '--name-only', fork, base, '--', ...files).trim() !== '';
  }

  static takeSide(p, f, theirs) {
    if (!gitOk(p, 'checkout', theirs ? '--theirs' : '--ours', '--', f)) {
      return false;
    }
    git(p, 'add', '--', f);
    return true;
  }
}
