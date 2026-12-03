// The optimizer in a run: start its agent when a trigger fires, apply its answer, and finish a split ticket.
import { getIssue, setStatus } from '../../update-gh-board/board.mjs';
import { branchName } from './base.mjs';
import { StopError, critical } from './errors.mjs';
import { SwarmLand } from './land.mjs';
import { tierName } from './ladder.mjs';
import { applyAnswer, ghTracker } from './optimizer-apply.mjs';
import { git, gitOk, cleanWorktree } from './proc.mjs';
import { OPTIMIZER_SCHEMA } from './schemas.mjs';

/** The optimizer has its own tier: the ticket's ladder is for the work. `swarm.roleModels.optimizer` pins a model. */
const OPTIMIZER_TIER = { model: 'sonnet', effort: 'medium' };

/** What led to the optimizer run: it goes in the prompt and in the comment on the issue. */
function numbersOf(T, { trigger, reason }) {
  const attempts = T.attempts ?? [];
  return {
    trigger: `${trigger}: ${reason}`,
    rounds: T.rounds,
    'FAIL rounds': T.failRounds ?? 0,
    cost: `$${(T.cost ?? 0).toFixed(2)}`,
    'timed-out agent runs': attempts.filter((a) => a.timedOut).length,
    'most compactions in an agent run': Math.max(0, ...attempts.map((a) => a.compactions ?? 0)),
  };
}

export class SwarmOptimize extends SwarmLand {
  /** The tracker the optimizer's answer goes to; null: the issues and the board of the config. */
  tracker = null;

  /**
   * Run the optimizer for trigger `hit` and apply its answer. The integration branch must hold the finished work.
   * True when it split the ticket: the ticket then waits for its sub-tickets.
   */
  async optimize(round, hit) {
    const { n, tier } = round;
    const T = this.t(n);
    T.triggered = [...(T.triggered ?? []), hit.trigger];
    this.setStep(n, null); // saves the state
    this.emit(`#${n} optimizer starts (${hit.trigger}): ${hit.reason}`);
    const numbers = numbersOf(T, hit);
    const answer = await this.askOptimizer(round, numbers);
    delete T.askSplit; // the owner's request had its run
    if (!answer) {
      return false;
    }
    // Kept until it is applied: a tracker failure is finished by the rerun, with no second optimizer run.
    T.answer = { answer, numbers, tier };
    this.save();
    return this.applyPending(n);
  }

  /** The optimizer's answer, or null when its agent failed: the ticket then goes on as it is. */
  async askOptimizer({ n, issue, tier }, numbers) {
    const cwd = this.wt(n, this.intRole(n));
    const head = git(cwd, 'rev-parse', 'HEAD');
    try {
      return await this.agent({
        role: 'swarm-optimizer',
        n,
        cwd,
        tier: OPTIMIZER_TIER,
        prompt: this.optimizerPrompt({ n, issue, tier }, numbers),
        schema: OPTIMIZER_SCHEMA,
      });
    } catch (error) {
      if (!(error instanceof StopError) || error.kind !== 'critical') {
        throw error;
      }
      this.emit(`#${n} optimizer failed: ${error.message}`);
      return null;
    } finally {
      if (git(cwd, 'rev-parse', 'HEAD') !== head || git(cwd, 'status', '--porcelain', '--untracked-files=no')) {
        this.emit(`#${n} optimizer changed the worktree; reset`);
        git(cwd, 'reset', '--hard', head);
      }
    }
  }

  optimizerPrompt({ n, issue, tier }, numbers) {
    const facts = Object.entries(numbers).map(([name, value]) => `- ${name}: ${value}`);
    return `Ticket #${n} in ${this.cfg.repo}: "${issue.title}". Its full text is below; do not fetch it again.
<ticket>
${(issue.body ?? '').trim()}
</ticket>
Your worktree (cwd): ${this.wt(n, this.intRole(n))}
Integration branch (the finished work): ${branchName(n, this.intRole(n))}
Base branch: ${this.baseOf(n)}
Swarm log: ${this.sw.log ?? 'none'}
The ticket runs at tier ${tierName(tier)}.
${facts.join('\n')}
`;
  }

  /** Apply the kept optimizer answer of ticket `n`. True when it split the ticket. */
  applyPending(n) {
    const T = this.t(n);
    const { answer, numbers, tier } = T.answer;
    let out;
    try {
      const tracker = this.tracker ?? ghTracker(this.cfg);
      out = applyAnswer({ source: n, answer, numbers, tracker, log: (line) => this.emit(line) });
    } catch (error) {
      throw critical(`optimizer answer not applied on the tracker: ${String(error.stderr || error.message)}`);
    }
    delete T.answer;
    if (out.applied && answer.action === 'replan') {
      // The ladder starts again at the new planned model.
      T.restart = { model: answer.model.toLowerCase(), at: T.failures };
    }
    this.save();
    if (!out.applied || answer.action !== 'split') {
      return false;
    }
    this.takeSplit(n, out.children, tier);
    return true;
  }

  /** Take the sub-tickets into the run, with the integration branch of `n` as their base. */
  takeSplit(n, children, tier) {
    const T = this.t(n);
    const base = branchName(n, this.intRole(n));
    for (const child of children) {
      const C = this.t(child);
      C.base ??= base;
      C.source = n;
    }
    T.split = { children, tier };
    T.phase = 'split';
    // A round that a timeout cut ends here: the sub-tickets do its work.
    this.history.closeRound(T, 'fail', T.timedOutWork ? 'build' : undefined);
    this.setStep(n, null); // saves the state
    // The sub-tickets squash onto the integration branch: no worktree may hold it.
    this.saveWip(n);
    this.removeWorktrees(n, { branches: false });
    this.emit(`#${n} split into ${children.map((c) => `#${c}`).join(' ')}, base ${base}`);
  }

  /** The base of a sub-ticket is a branch of its source; make it again when a cleanup removed an empty one. */
  ensureBase(n) {
    const base = this.baseOf(n);
    if (base !== this.base && !gitOk(this.root, 'rev-parse', '--verify', `refs/heads/${base}`)) {
      git(this.root, 'branch', base, this.base);
    }
  }

  /** True when every sub-ticket of split ticket `n` is closed. */
  splitDone(n) {
    return this.t(n).split.children.every((child) => getIssue(this.cfg, child).state !== 'OPEN');
  }

  /** Every sub-ticket is done: bring the integration branch of `n` to its base and close it. */
  async finishSplit(n) {
    const T = this.t(n);
    const issue = getIssue(this.cfg, n);
    const { tier } = T.split;
    T.phase = 'running';
    this.save();
    setStatus(this.cfg, n, 'In progress');
    this.emit(`#${n} all sub-tickets done: landing`);
    await this.ensureWorktrees(n);
    const merge = this.wt(n, this.intRole(n));
    cleanWorktree(merge);
    await this.pauseGate();
    this.setStep(n, 'merge');
    await this.mergeBranch({ n, tier, issue, ref: this.baseOf(n), side: 'base' });
    await this.relinkDeps(n, merge);
    this.setStep(n, 'gates');
    const failed = await this.runChecks(n, merge);
    if (failed) {
      throw critical(`gate failed after the sub-tickets: ${failed.cmd}\n${failed.tail.slice(-800)}`);
    }
    await this.pauseGate();
    return this.land(n, issue, tier);
  }
}
