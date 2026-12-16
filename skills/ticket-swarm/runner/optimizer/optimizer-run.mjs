// The optimizer in a run: start its agent when a trigger fires, apply its answer, and finish a split ticket.
import { getIssue, setStatus } from '../../../update-gh-board/board.mjs';
import { branchName } from '../loop/base.mjs';
import { StopError, critical } from '../loop/errors.mjs';
import { readJson } from '../files.mjs';
import { SwarmLand } from '../merge/land.mjs';
import { asTier, tierName } from '../ladder/ladder.mjs';
import { applyAnswer, ghTracker, undoAnswer } from './optimizer-apply.mjs';
import { optimizerRows, readEvents, writeEvent } from './optimizer-events.mjs';
import { git, gitOk, cleanWorktree } from '../run-files/proc.mjs';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { OPTIMIZER_SCHEMA } from '../loop/schemas.mjs';

/** The optimizer has its own tier: the ticket's ladder is for the work. `swarm.roleModels.optimizer` pins a model. */
const OPTIMIZER_TIER = { model: 'tier2', effort: 'medium' };

/** What the optimizer's agent runs cost on ticket state `T`. */
const optimizerCost = (T) =>
  (T.attempts ?? []).filter((a) => a.role === 'optimizer').reduce((sum, a) => sum + (a.cost ?? 0), 0);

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
    const event = { id: `${n}-${hit.trigger}-${Date.now()}`, ticket: n, trigger: hit.trigger, reason: hit.reason };
    writeEvent(this.dir, this.key, { event: 'start', ...event });
    const spent = optimizerCost(T);
    let answer = null;
    try {
      answer = await this.askOptimizer(round, numbers);
    } finally {
      if (!answer) {
        const costUsd = optimizerCost(this.t(n)) - spent;
        writeEvent(this.dir, this.key, { event: 'answer', ...event, answer: 'failed', costUsd });
      }
    }
    delete T.askSplit; // the owner's request had its run
    if (!answer) {
      return false;
    }
    // Kept until it is applied: a tracker failure is finished by the rerun, with no second optimizer run.
    T.answer = { answer, numbers, tier, event: { ...event, costUsd: optimizerCost(T) - spent } };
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
    const { answer, numbers, tier, event } = T.answer;
    let out;
    try {
      const tracker = this.tracker ?? ghTracker(this.cfg);
      if (!T.answer.before) {
        // Read before the first apply: a rerun would read the new model.
        const issue = tracker.getIssue(n);
        const planned = issue.item?.planned ?? issue.planned ?? tier?.model ?? null;
        T.answer.before = { planned, restart: T.restart ?? null };
        this.save();
      }
      out = applyAnswer({ source: n, answer, numbers, tracker, log: (line) => this.emit(line) });
    } catch (error) {
      throw critical(`optimizer answer not applied on the tracker: ${String(error.stderr || error.message)}`);
    }
    const { before } = T.answer;
    delete T.answer;
    if (event) {
      writeEvent(this.dir, this.key, {
        event: 'answer',
        ...event,
        answer: answer.action,
        reasons: answer.reason?.trim() ?? '',
        children: out.children,
        model: answer.action === 'replan' ? asTier(String(answer.model).toLowerCase()) : null,
        applied: out.applied,
        before,
      });
    }
    if (out.applied && answer.action === 'replan') {
      // The ladder starts again at the new planned model.
      T.restart = { model: asTier(answer.model.toLowerCase()), at: T.failures };
    }
    this.save();
    if (!out.applied || answer.action !== 'split') {
      return false;
    }
    this.takeSplit(n, out.children, tier);
    return true;
  }

  /** Take the `undo` requests of the owner. A refused or failed one only goes to the log. */
  takeUndos() {
    const pre = `${this.key}.undo-`;
    const files = existsSync(this.dir) ? readdirSync(this.dir) : [];
    for (const f of files.filter((x) => x.startsWith(pre) && x.endsWith('.json'))) {
      const file = path.join(this.dir, f);
      const request = readJson(file);
      rmSync(file);
      if (request) {
        this.undo(request.id);
      }
    }
  }

  /** Take back the optimizer answer `id`, while that is still possible. */
  undo(id) {
    const events = readEvents(this.dir, this.key);
    const row = optimizerRows(events, { key: this.key, tickets: this.state.tickets }).find((r) => r.id === id);
    if (!row?.undo) {
      this.emit(`optimizer undo refused: ${row ? `#${row.ticket} cannot be undone any more` : `no answer ${id}`}`);
      return;
    }
    const { ticket: n, answer: action, children } = row;
    const { before } = events.find((e) => e.event === 'answer' && e.id === id);
    try {
      const tracker = this.tracker ?? ghTracker(this.cfg);
      const log = (line) => this.emit(line);
      undoAnswer({ source: n, action, children, planned: before?.planned, tracker, log });
    } catch (error) {
      this.emit(`#${n} optimizer undo failed: ${String(error.stderr || error.message)}`);
      return;
    }
    const T = this.t(n);
    if (action === 'replan') {
      // With no earlier restart, one at failure 0 is the ladder of the planned model.
      T.restart =
        before?.restart ?? (before?.planned ? { model: asTier(before.planned.toLowerCase()), at: 0 } : undefined);
    } else {
      for (const child of children) {
        delete this.state.tickets[child];
      }
      delete T.split;
      T.phase = 'resume';
    }
    this.save();
    writeEvent(this.dir, this.key, { event: 'undo', id, ticket: n });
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
  splitDone(n, read = (child) => getIssue(this.cfg, child)) {
    return this.t(n).split.children.every((child) => read(child).state !== 'OPEN');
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
      // The start of the tail names the failed tests (`gateTail`); its end is only the summary.
      throw critical(`gate failed after the sub-tickets: ${failed.cmd}\n${failed.tail.slice(0, 1600)}`);
    }
    await this.pauseGate();
    return this.land(n, issue, tier);
  }
}
