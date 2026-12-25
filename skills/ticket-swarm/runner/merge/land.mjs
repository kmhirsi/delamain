import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { setStatus, setCost, done, comment, readMark } from '../../../update-gh-board/board.mjs';
import { isDocPath, isTheirs } from '../../private/files.mjs';
import { syncDocs } from '../../private/sync.mjs';
import { branchName } from '../loop/base.mjs';
import { SwarmCatchUp } from './catchup.mjs';
import { StopError, critical } from '../loop/errors.mjs';
import { RESUMABLE, tierName } from '../ladder/ladder.mjs';
import { checkoutOf, git, gitOk, gitOptions, refuseDefaultBranch, syncMovedCheckout } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const LOG_HEADER = '| Ticket | Round | Tier | Result | Notes |\n| --- | --- | --- | --- | --- |\n';

function squashIn(p, ref, msgFile) {
  try {
    git(p, 'merge', '--squash', ref);
  } catch (error) {
    gitOk(p, 'reset', '--merge');
    throw critical(`merge --squash refused in ${p}: ${String(error.stderr || error.message).slice(0, 300)}`);
  }
  try {
    git(p, 'commit', '--cleanup=whitespace', '-F', msgFile);
  } catch (error) {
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
    this.setStep(n, null);
    this.emit(`#${n} DONE rounds=${T.rounds} cost=$${cost.toFixed(2)}`);
  }

  logRows(n, file) {
    if (!existsSync(file)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `# Swarm log\n\n${LOG_HEADER}`);
    }
    appendFileSync(file, `${this.t(n).rows.join('\n')}\n`);
  }

  commitLog(n, merge) {
    if (readMark(this.root) && isDocPath(this.sw.log) && !isTheirs(this.root, this.sw.log)) {
      syncDocs(this.root);
      this.logRows(n, path.join(this.root, this.sw.log));
      syncDocs(this.root);
      return;
    }
    const lp = path.join(merge, this.sw.log);
    spawnSync('git', ['checkout', 'HEAD', '--', this.sw.log], { ...gitOptions(merge), windowsHide: true });
    this.logRows(n, lp);
    git(merge, 'add', '--', this.sw.log);
    git(merge, 'commit', '-m', `Swarm log for #${n}`);
  }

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
    appendFileSync(path.join(this.dir, 'landed'), `${sha}\n`);
    return sha;
  }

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
    delete T.heldRound;
    delete T.roundDone;
    this.history.closeRound(T, 'fail');
    this.setStep(n, null);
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
