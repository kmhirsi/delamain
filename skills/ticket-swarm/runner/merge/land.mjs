// The end of a ticket: land it as one commit on the base, or stop it.
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { setStatus, setCost, done, comment } from '../../../update-gh-board/board.mjs';
import { branchName } from '../loop/base.mjs';
import { SwarmCatchUp } from './catchup.mjs';
import { StopError, critical } from '../loop/errors.mjs';
import { RESUMABLE, tierName } from '../ladder/ladder.mjs';
import { checkoutOf, git, gitOk, gitOptions, refuseDefaultBranch, syncMovedCheckout } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const LOG_HEADER = '| Ticket | Round | Tier | Result | Notes |\n| --- | --- | --- | --- | --- |\n';

/** Squash `ref` into the branch checked out in `p`. Returns the new commit. */
function squashIn(p, ref, msgFile) {
  try {
    git(p, 'merge', '--squash', ref);
  } catch (error) {
    gitOk(p, 'reset', '--merge');
    throw critical(`merge --squash refused in ${p}: ${String(error.stderr || error.message).slice(0, 300)}`);
  }
  try {
    // The subject starts with "#<n>": the default cleanup would drop it as a comment line.
    git(p, 'commit', '--cleanup=whitespace', '-F', msgFile);
  } catch (error) {
    // Leave the checkout as it was: unstage the squash and restore the files.
    gitOk(p, 'reset', '--merge');
    throw critical(`squash commit refused in ${p}: ${`${error.stdout ?? ''}${error.stderr ?? ''}`.slice(-300)}`);
  }
  return git(p, 'rev-parse', 'HEAD');
}

export class SwarmLand extends SwarmCatchUp {
  async land(n, issue, tier) {
    const T = this.t(n);
    setStatus(this.cfg, n, 'In review');
    const merge = this.wt(n, this.intRole(n));
    this.setStep(n, 'merge');
    await this.mergeBranch({ n, tier, issue, ref: this.baseOf(n), side: 'base' });
    this.setStep(n, 'squash');
    // Swarm log rows land with the squash.
    if (this.sw.log && T.rows.length > 0) {
      this.commitLog(n, merge);
    }
    const subject = `#${n} ${issue.title}`.slice(0, 72);
    const msg = `${subject}\n\nSwarm: ${T.rounds} round(s), final tier ${tierName(tier)}.\n\n${this.coAuthor(tier.model, n)}`;
    const sha = await this.squash(n, msg);
    this.emit(`#${n} squashed as ${sha.slice(0, 8)} on ${this.baseOf(n)}`);
    const cost = T.cost || 0;
    done(this.cfg, n, {
      rounds: T.rounds,
      body: `Squashed as ${sha} on \`${this.baseOf(n)}\` after ${T.rounds} round(s), API cost $${cost.toFixed(2)}.\n\nReviewer checks:\n${(T.commands || []).map((c) => `- ${c}`).join('\n')}`,
      cost,
    });
    this.removeWorktrees(n, { branches: true });
    T.phase = 'done';
    T.commit = sha;
    this.setStep(n, null); // saves the state
    this.emit(`#${n} DONE rounds=${T.rounds} cost=$${cost.toFixed(2)}`);
  }

  /** Append the ticket's rows to the swarm log and commit it on the integration branch. */
  commitLog(n, merge) {
    const lp = path.join(merge, this.sw.log);
    // A rerun after a failed log commit starts from the committed log, so rows do not repeat.
    spawnSync('git', ['checkout', 'HEAD', '--', this.sw.log], { ...gitOptions(merge), windowsHide: true });
    if (!existsSync(lp)) {
      mkdirSync(path.dirname(lp), { recursive: true });
      writeFileSync(lp, `# Swarm log\n\n${LOG_HEADER}`);
    }
    appendFileSync(lp, `${this.t(n).rows.join('\n')}\n`);
    git(merge, 'add', '--', this.sw.log);
    git(merge, 'commit', '-m', `Swarm log for #${n}`);
  }

  /** Squash ticket/<n> onto its base as one commit, without touching unrelated staged work. */
  async squash(n, msg) {
    const ref = branchName(n, this.intRole(n));
    const base = this.baseOf(n);
    refuseDefaultBranch(this.root, base);
    const dir = checkoutOf(this.root, base);
    const msgFile = path.join(this.dir, `msg-${n}.txt`);
    writeFileSync(msgFile, msg);
    if (!dir) {
      const tree = git(this.root, 'rev-parse', `${ref}^{tree}`);
      const old = git(this.root, 'rev-parse', base);
      const sha = git(this.root, 'commit-tree', tree, '-p', old, '-F', msgFile);
      git(this.root, 'update-ref', `refs/heads/${base}`, sha, old);
      return sha;
    }
    await this.waitForIndex(n, dir);
    const sha = squashIn(dir, ref, msgFile);
    // A file, not memory: runs at the same time in this repo read it too.
    appendFileSync(path.join(this.dir, 'landed'), `${sha}\n`);
    return sha;
  }

  /** Wait until checkout `p` has no staged changes. An index left behind by a moved branch is moved first. */
  async waitForIndex(n, p) {
    const old = syncMovedCheckout(p);
    if (old) {
      this.emit(`#${n} ${p} was behind its branch (index at ${old.slice(0, 8)}): moved it to the branch tip`);
    }
    for await (const i of loopWhile((at) => at < 30 && !gitOk(p, 'diff', '--cached', '--quiet'))) {
      if (i === 0) {
        this.emit(`#${n} waiting: ${p} has staged changes from another session`);
      }
      await sleep(10e3);
    }
    if (!gitOk(p, 'diff', '--cached', '--quiet')) {
      throw critical(`${p} index busy; squash not done`);
    }
  }

  stop(n, err) {
    const T = this.t(n);
    T.phase = err instanceof StopError ? err.kind : 'critical';
    T.reason = err.message;
    // A retry after a stop is a new round, also when a pause had cut this one.
    delete T.heldRound;
    delete T.roundDone;
    this.history.closeRound(T, 'fail'); // a stop cut the round: it names the stage the stop was in
    this.setStep(n, null); // saves the state
    let line = `STOP ${T.phase}: ${err.message}`;
    if (T.phase === 'permission') {
      line = `NEED permission: ${err.message} (add a rule to swarm.allow in board.json, then rerun)`;
    } else if (err.review) {
      line = `NEED blocked ${n}: ${err.message}`;
    }
    this.emit(`#${n} ${line}`);
    const wip = this.saveWip(n);
    if (wip.length > 0) {
      this.emit(`#${n} uncommitted work saved: ${wip.join(', ')}`);
    }
    try {
      setStatus(this.cfg, n, 'Backlog');
      if (T.cost) {
        setCost(this.cfg, n, T.cost);
      }
      comment(this.cfg, n, this.stopComment(n, err, wip));
    } catch (error) {
      this.emit(`#${n} board/comment write failed: ${error.message}`);
    }
    if (!RESUMABLE.has(T.phase)) {
      this.removeWorktrees(n, { branches: false });
    }
  }

  stopComment(n, err, wip) {
    const T = this.t(n);
    const open = T.findings
      .map((f, i) => `${i + 1}. [${f.role}] ${f.file}${f.line ? `:${f.line}` : ''} ${f.problem}`)
      .join('\n');
    const saved =
      wip.length > 0
        ? ` Uncommitted work: ${wip.map((r) => `\`${r}\``).join(', ')} (see it with \`git show --stat <ref>\`).`
        : '';
    return `Swarm stopped (${T.phase}): ${err.message}\n\nRounds: ${T.rounds}. Work kept on branch \`${branchName(n, this.intRole(n))}\`.${saved}\n\n${open ? `Open findings:\n${open}\n\n` : ''}${LOG_HEADER}${T.rows.join('\n')}`;
  }
}
