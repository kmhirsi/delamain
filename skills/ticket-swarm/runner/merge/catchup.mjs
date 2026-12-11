// Parent catch-up: merge a ref into the parent's base branch.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getIssue } from '../../../update-gh-board/board.mjs';
import { removeWorktree } from '../worktrees/deps.mjs';
import { critical } from '../loop/errors.mjs';
import { keepBeat, writeLanding } from './landing.mjs';
import { SwarmMerge } from './merge.mjs';
import { checkoutOf, sh, git, gitOk, syncMovedCheckout } from '../run-files/proc.mjs';
import { MERGE_SCHEMA } from '../loop/schemas.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

export class SwarmCatchUp extends SwarmMerge {
  /**
   * Merge `ref` into the base in a worktree of its own, then run the repo gates. A merger agent settles
   * conflicts. A rerun resumes in the kept worktree. The worktree is detached, so a live runner's squashes
   * keep landing on the base meanwhile; `landCatchUp` takes them in at the end.
   */
  async catchUp(parent, ref, { tier, note, landFailed = false }) {
    this.landing(parent, { step: 'catchup', state: 'run', checks: [], reason: null });
    const stop = keepBeat(this.root, parent);
    // A rerun starts with nothing of the last one.
    const cleared = { commits: undefined, failedCmd: undefined, failedTests: undefined, tail: undefined };
    const fresh = { steps: [], pass: 1, newCommits: undefined, sha: undefined };
    // A run that died left its step; without it, `mark` dates the first step of this run.
    this.state.step = null;
    this.mark({
      ...cleared,
      ...fresh,
      phase: 'running',
      stepAt: new Date().toISOString(),
      ref,
      tier,
      reason: undefined,
    });
    try {
      await this.runCatchUp(parent, ref, { tier, note, landFailed });
      this.mark({ phase: 'done', step: null });
      this.landing(parent, { step: 'tests', state: 'done' });
    } catch (error) {
      // The first line names what failed; the rest is output.
      const reason = String(error.message).split(/\r?\n/u)[0].slice(0, 300);
      this.mark({ phase: 'failed', step: null, reason });
      this.landing(parent, { state: 'failed', reason });
      // The end line: without it the Web UI takes the catch-up for a runner that died, and restarts it.
      this.emit(`#${parent} catch-up FAILED: ${reason}`);
      throw error;
    } finally {
      stop();
    }
  }

  /**
   * Save where the catch-up stands in its state file, for the Web UI. A new `step` gets a new `stepAt`, closes the
   * time `ms` of the step before in `steps`, and is added there as `{ step, at }`; a null step only closes it.
   */
  mark(patch) {
    const moved = patch.step !== undefined && patch.step !== this.state.step;
    if (!moved) {
      Object.assign(this.state, patch);
      this.save();
      return;
    }
    const now = new Date();
    const at = now.toISOString();
    const steps = [...(patch.steps ?? this.state.steps ?? [])];
    const last = steps.at(-1);
    if (last && last.ms === undefined) {
      steps[steps.length - 1] = { ...last, ms: Math.max(0, now.getTime() - new Date(last.at).getTime()) };
    }
    if (patch.step) {
      steps.push({ step: patch.step, at });
    }
    Object.assign(this.state, patch, { stepAt: at, steps });
    this.save();
  }

  /** Write the landing record of `parent`. */
  landing(parent, patch) {
    writeLanding(this.root, parent, patch);
  }

  async runCatchUp(parent, ref, { tier, note, landFailed }) {
    if (!gitOk(this.root, 'rev-parse', '-q', '--verify', `${ref}^{commit}`)) {
      throw critical(
        `catch-up: ${ref} is no commit or branch here (a merged PR deletes its branch: use --from <default>)`,
      );
    }
    const p = path.join(this.root, '.claude', 'worktrees', `p${parent}-catchup`);
    if (!existsSync(path.join(p, '.git'))) {
      gitOk(this.root, 'worktree', 'prune');
      git(this.root, 'worktree', 'add', '--detach', p, this.base);
    }
    if (this.sw.shareDeps || this.sw.install) {
      this.mark({ step: 'deps' });
    }
    if (this.sw.shareDeps) {
      await this.ensureDeps(parent, p);
    } else if (this.sw.install) {
      await sh(this.sw.install, [], { cwd: p, shell: true, timeoutMs: 20 * 60e3 });
    }
    this.mark({ step: 'merging' });
    if (gitOk(p, 'rev-parse', '-q', '--verify', `${ref}^{commit}`)) {
      // Not from HEAD: the worktree kept by a failed run already holds its merge.
      this.mark({ commits: Number(git(p, 'rev-list', '--count', `${this.base}..${ref}`)) });
    }
    this.emit(`#${parent} catch-up: merge ${ref} into ${this.base}`);
    if (!gitOk(p, 'merge', '--no-ff', '--no-edit', ref)) {
      await this.settleCatchUp({ parent, p, ref, tier, note });
    }
    await this.catchUpGates(parent, p, landFailed);
    await this.landCatchUp(parent, p, tier, landFailed);
    removeWorktree(this.root, this.sw.shareDeps, p);
    gitOk(this.root, 'worktree', 'prune');
    this.emit(`#${parent} catch-up DONE: ${this.base} at ${git(this.root, 'rev-parse', '--short', this.base)}`);
  }

  /**
   * With `landFailed` (`--land-failed`), a failed gate is logged and the merge still lands: a clean merge whose
   * tests fail can then be fixed by a ticket on the parent branch, which never holds the failing code otherwise.
   */
  async catchUpGates(parent, p, landFailed = false) {
    this.landing(parent, { step: 'tests', state: 'run' });
    this.mark({ step: 'gates' });
    // A catch-up runs the unit level, like a ticket round; the full suite runs at the end gates and in CI.
    const commands = this.sw.ticketChecks ?? this.sw.checks ?? [];
    const stage = { commands, rerun: this.sw.rerun ?? [], fail: 'soft' };
    const { stage: ran, level, e2e } = this.ticketGates(parent, p, stage);
    const failed = await this.runChecks(parent, p, ran, { why: 'catch-up', level, e2e, label: 'catchup' });
    if (!failed) {
      return;
    }
    this.mark({ failedCmd: failed.cmd, failedTests: failed.failedTests, tail: failed.tail.slice(-2500) });
    if (!landFailed) {
      throw critical(`catch-up gate failed: ${failed.cmd}\n${failed.tail.slice(-800)}`);
    }
    const tests = (failed.failedTests ?? []).join('; ');
    this.emit(`#${parent} catch-up gate failed, landing anyway (--land-failed): ${failed.cmd}${tests && `: ${tests}`}`);
  }

  /**
   * The end of a `ticket` run whose tickets `only` are all done: the full repo gates once on the base branch, in a
   * detached worktree of their own. Logs the result; returns the failure, or null.
   */
  async endGates(only) {
    if ((this.sw.checks ?? []).length === 0 || !only.every((n) => this.state.tickets[n]?.phase === 'done')) {
      return null;
    }
    const label = only.join(',');
    const p = path.join(this.root, '.claude', 'worktrees', `${this.key}-end`);
    removeWorktree(this.root, this.sw.shareDeps, p);
    gitOk(this.root, 'worktree', 'prune');
    git(this.root, 'worktree', 'add', '--detach', p, this.base);
    let failed;
    const since = Date.now();
    const sha = git(this.root, 'rev-parse', '--short', this.base);
    const setEnd = (patch) => {
      this.state.endGates = { base: this.base, sha, since, ...patch };
      this.save();
    };
    setEnd({ phase: 'running', ms: 0, failedCmd: null, tail: '' });
    try {
      if (this.sw.shareDeps) {
        await this.ensureDeps(label, p);
      } else if (this.sw.install) {
        await sh(this.sw.install, [], { cwd: p, shell: true, timeoutMs: 20 * 60e3 });
      }
      this.emit(`#${label} end gates: full suite on ${this.base} at ${git(p, 'rev-parse', '--short', 'HEAD')}`);
      failed = await this.runChecks(label, p, this.boardGates(), { why: 'end of the run', label: 'end' });
    } catch (error) {
      setEnd({
        phase: 'failed',
        ms: Date.now() - since,
        failedCmd: null,
        tail: String(error?.message ?? error).slice(-2500),
      });
      throw error;
    } finally {
      removeWorktree(this.root, this.sw.shareDeps, p);
      gitOk(this.root, 'worktree', 'prune');
    }
    const ms = Date.now() - since;
    if (failed) {
      setEnd({ phase: 'failed', ms, failedCmd: failed.cmd, tail: String(failed.tail ?? '').slice(-2500) });
    } else {
      setEnd({ phase: 'passed', ms, failedCmd: null, tail: '' });
    }
    if (failed) {
      this.emit(`#${label} END GATES FAILED on ${this.base}: ${failed.cmd}\n${failed.tail.slice(-800)}`);
    } else {
      this.emit(`#${label} end gates passed on ${this.base}`);
    }
    return failed;
  }

  /**
   * Move the base to the catch-up tip. Tickets that landed meanwhile are merged in first (a conflict goes
   * to the merger, as in the first merge) and the gates rerun; update-ref checks the old tip. The first merge is
   * pass 1; each merge of a moved base is the `resync` step of the next pass, up to pass 5.
   */
  async landCatchUp(parent, p, tier, landFailed = false) {
    for await (const i of loopWhile((turn) => turn < 4)) {
      const cur = git(this.root, 'rev-parse', this.base);
      if (!gitOk(p, 'merge-base', '--is-ancestor', cur, 'HEAD')) {
        const ref = `the new ${this.base} commits (${cur.slice(0, 8)})`;
        this.emit(`#${parent} catch-up: merge ${ref}`);
        this.landing(parent, { step: 'catchup', state: 'run' });
        const newCommits = Number(git(p, 'rev-list', '--count', `HEAD..${cur}`));
        this.mark({ step: 'resync', pass: i + 2, newCommits, sha: cur.slice(0, 8) });
        if (!gitOk(p, 'merge', '--no-edit', cur)) {
          await this.settleCatchUp({ parent, p, ref, tier, note: undefined });
        }
        await this.catchUpGates(parent, p, landFailed);
      }
      this.mark({ step: 'land' });
      if (gitOk(this.root, 'update-ref', `refs/heads/${this.base}`, git(p, 'rev-parse', 'HEAD'), cur)) {
        // A checkout of the base elsewhere would keep the old tree in its index: a squash there sees it as busy.
        const dir = checkoutOf(this.root, this.base);
        if (dir && !syncMovedCheckout(dir) && !gitOk(dir, 'diff', '--cached', '--quiet')) {
          this.emit(`#${parent} catch-up: ${dir} has ${this.base} checked out and could not move to the new tip`);
        }
        return;
      }
    }
    throw critical(`catch-up: ${this.base} kept moving; rerun to land`);
  }

  async settleCatchUp({ parent, p, ref, tier, note }) {
    if (!gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
      throw critical(`catch-up merge of ${ref} did not start`);
    }
    const files = git(p, 'diff', '--name-only', '--diff-filter=U').split(/\r?\n/u).filter(Boolean);
    this.emit(`#${parent} catch-up conflicts: ${files.join(', ')}`);
    const prompt = this.catchUpPrompt({ parent, p, ref, tier, note, files });
    this.mark({ step: 'merger' });
    const out = await this.agent({ role: 'swarm-merger', n: parent, cwd: p, tier, prompt, schema: MERGE_SCHEMA });
    if (!out.resolved || gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) {
      this.dropSettledCatchUp(p);
      throw critical(`catch-up merge of ${ref} not settled: ${out.summary}`);
    }
    this.emit(`#${parent} catch-up merger: ${out.summary.split(/\r?\n/u)[0].slice(0, 200)}`);
  }

  catchUpPrompt({ parent, p, ref, tier, note, files }) {
    const issue = getIssue(this.cfg, parent);
    return `Parent #${parent} in ${this.cfg.repo}: "${issue.title}". Branch ${this.base} holds its finished children.
<parent>
${(issue.body ?? '').trim()}
</parent>
Your worktree (cwd): ${p}
Commands already run in this worktree. Run each one bare, with no "cd ... &&" prefix and no "&&" chain.
Commit hooks always run. When a hook fails, fix the cause (a hook that says to update a baseline means run that update) and commit again.
Co-author line for commits: ${this.coAuthor(tier.model)}
Task: the merge of ${ref} into ${this.base} stopped on conflicts in: ${files.join(', ')}.
Keep the parent's changes and every change ${ref} made: when ${this.base} moved or rewrote code that ${ref} edited, apply the ${ref} edit to the new code. Stage the paths, and commit with git commit --no-edit. If you cannot, run git merge --abort and report resolved=false.${
      note
        ? `
Guidance from the orchestrator: ${note}`
        : ''
    }`;
  }

  /**
   * An aborted first merge leaves nothing to resume. Keep the worktree when its HEAD holds a settled
   * merge that is not on the base yet (an aborted landing merge).
   */
  dropSettledCatchUp(p) {
    if (
      !gitOk(p, 'rev-parse', '-q', '--verify', 'MERGE_HEAD') &&
      !git(p, 'status', '--porcelain') &&
      gitOk(this.root, 'merge-base', '--is-ancestor', git(p, 'rev-parse', 'HEAD'), this.base)
    ) {
      removeWorktree(this.root, this.sw.shareDeps, p);
      gitOk(this.root, 'worktree', 'prune');
    }
  }
}
