// The reviewer's verdict on a merged round: its log row, the findings and the ladder step.
import { setStatus } from '../../update-gh-board/board.mjs';
import { markRepeat } from './findings.mjs';
import { softOrHardFail, tierName } from './ladder.mjs';
import { optimizerConfig } from './optimizer.mjs';
import { SwarmOptimize } from './optimizer-run.mjs';
import { git } from './proc.mjs';
import { clip } from './text.mjs';

export class SwarmVerdict extends SwarmOptimize {
  /**
   * Review the merged round with the reviewers of `stage` (the first `review` stage when none), and log its row.
   * `ran`: the gate commands that passed on this HEAD before it.
   */
  async reviewMerge({ n, issue, tier }, merge, { stage, ran } = {}) {
    const T = this.t(n);
    const head = git(merge, 'rev-parse', 'HEAD');
    T.reviewHead = head;
    this.setStep(n, 'review'); // saves the state
    setStatus(this.cfg, n, 'In review');
    const rv = await this.review({ n, issue, cwd: merge, tier, stage, ran });
    delete T.reviewHead;
    if (git(merge, 'rev-parse', 'HEAD') !== head || git(merge, 'status', '--porcelain', '--untracked-files=no')) {
      this.emit(`#${n} reviewer changed the worktree; reset`);
      git(merge, 'reset', '--hard', head);
    }
    // A PASS row waits for the last check stage: a stop after it lands the round with no new one.
    if (rv.verdict === 'FAIL') {
      this.logRow(n, tier, rv);
    }
    // A skipped check does not fail the branch: say so, so that a person can run it.
    for (const check of rv.skipped ?? []) {
      this.emit(`#${n} check not run: ${clip(check.replaceAll(/\r?\n/gu, ' '), 200)}`);
    }
    this.emit(`#${n} reviewer ${rv.verdict}${rv.verdict === 'FAIL' ? `: ${rv.findings.length} finding(s)` : ''}`);
    return rv;
  }

  /** The log row of a reviewed round. */
  logRow(n, tier, rv) {
    const note =
      rv.verdict === 'PASS'
        ? clip(rv.commands.join('; '), 200)
        : clip(rv.findings.map((f) => `${f.file}: ${f.problem}`).join('; '), 300);
    this.t(n).rows.push(
      `| #${n} | ${this.t(n).rounds} | ${tierName(tier)} | ${rv.verdict} | ${note.replaceAll('|', '/').replaceAll(/\r?\n/gu, ' ')} |`,
    );
  }

  /** One `review` stage: its reviewers at the same time. The review on a PASS, else false. */
  async reviewStage(round, { stage, merge, ran }) {
    const rv = await this.reviewMerge(round, merge, { stage, ran });
    if (rv.verdict === 'PASS') {
      return rv;
    }
    this.reviewFail(round.n, rv, stage);
    return false;
  }

  /** A FAIL of a review `stage`: its `fail` says if it counts soft, or hard (soft only for small new findings). */
  reviewFail(n, rv, stage) {
    const T = this.t(n);
    setStatus(this.cfg, n, 'In progress');
    const prev = new Set(T.findings.map((f) => `${f.file}|${f.problem}`));
    T.findings = rv.findings.map((f) => markRepeat(f, prev));
    this.history.recordFindings(T, T.findings);
    T.failRounds = (T.failRounds ?? 0) + 1;
    T.unfinished = Boolean(rv.unfinished);
    // Work left undone because of the size goes to the optimizer before the ladder takes a step.
    if (T.unfinished && optimizerConfig(this.cfg) && this.state.optimizer !== false && !T.triggered?.includes('size')) {
      this.history.closeRound(T, 'fail');
      this.save();
      return;
    }
    // Small, new findings need no stronger model: they count as a soft failure, like a gate failure.
    const soft = stage?.fail === 'soft' || T.findings.every((f) => f.size === 'small' && !f.repeat);
    softOrHardFail(T, soft, this.ladderOf(n));
    this.history.closeRound(T, soft ? 'soft' : 'fail', stage?.id);
    this.save();
  }
}
