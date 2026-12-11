// The runner's side of the optimizer triggers: which one is due, and leaving a timed-out agent to the optimizer.
import { triggerFor } from './optimizer.mjs';
import { SwarmPause } from '../pause/pause-gate.mjs';
import { OptimizeSignalError } from '../loop/signal.mjs';

/** The roles whose timeout can start the optimizer before another attempt. */
const SPLIT_ROLES = new Set(['swarm-coder', 'swarm-tester', 'swarm-reviewer']);

export class SwarmTriggers extends SwarmPause {
  /** The tickets in their work rounds: only their agents can start the optimizer. */
  ticketRuns = new Set();

  /** The trigger that starts the optimizer for ticket `n` now, or null. Its own runs do not count. */
  dueTrigger(n) {
    // The owner turned the optimizer off for this run (the Delegate dialog).
    if (this.state.optimizer === false) {
      return null;
    }
    const T = this.t(n);
    const attempts = (T.attempts ?? []).filter((a) => a.role !== 'optimizer');
    return triggerFor({ ...T, attempts }, this.cfg);
  }

  /** After a timed-out run: when the optimizer is due, commit the work and leave the attempts to it. */
  yieldToOptimizer({ n, role, cwd }) {
    if (!this.ticketRuns.has(n) || !SPLIT_ROLES.has(role) || this.dueTrigger(n)?.trigger !== 'timeout') {
      return;
    }
    if (role !== 'swarm-reviewer') {
      this.commitWip(n, cwd);
    }
    throw new OptimizeSignalError(`${role} timed out`);
  }

  /** Commit the uncommitted work of worktree `cwd` on its branch; the worktree layer does it. */
  commitWip(n, cwd) {
    throw new Error(`no worktree layer in ${this.key} to commit the work of #${n} in ${cwd}`);
  }
}
