import { triggerFor } from './optimizer.mjs';
import { SwarmPause } from '../pause/pause-gate.mjs';
import { OptimizeSignalError } from '../loop/signal.mjs';

const SPLIT_ROLES = new Set(['swarm-coder', 'swarm-tester', 'swarm-reviewer']);

export class SwarmTriggers extends SwarmPause {
  ticketRuns = new Set();

  dueTrigger(n) {
    if (this.state.optimizer === false) {
      return null;
    }
    const T = this.t(n);
    const attempts = (T.attempts ?? []).filter((a) => a.role !== 'optimizer');
    return triggerFor({ ...T, attempts }, this.cfg);
  }

  yieldToOptimizer({ n, role, cwd }) {
    if (!this.ticketRuns.has(n) || !SPLIT_ROLES.has(role) || this.dueTrigger(n)?.trigger !== 'timeout') {
      return;
    }
    if (role !== 'swarm-reviewer') {
      this.commitWip(n, cwd);
    }
    throw new OptimizeSignalError(`${role} timed out`);
  }

  commitWip(n, cwd) {
    throw new Error(`no worktree layer in ${this.key} to commit the work of #${n} in ${cwd}`);
  }
}
