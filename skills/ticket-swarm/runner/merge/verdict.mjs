import { setStatus } from '../../../update-gh-board/board.mjs';
import { StopError } from '../loop/errors.mjs';
import { markRepeat } from '../loop/findings.mjs';
import { softOrHardFail, tierName } from '../ladder/ladder.mjs';
import { optimizerConfig } from '../optimizer/optimizer.mjs';
import { SwarmOptimize } from '../optimizer/optimizer-run.mjs';
import { git } from '../run-files/proc.mjs';
import { clip } from '../run-files/text.mjs';

export function parseVerdict(text) {
  const { kind, reason, ...rv } = JSON.parse(text);
  if (rv.verdict !== 'PASS' && rv.verdict !== 'FAIL') {
    throw new Error(`Bad reviewer verdict "${rv.verdict}"`);
  }
  const out = { ...rv, findings: rv.findings ?? [], commands: rv.commands ?? [] };
  if (rv.verdict !== 'FAIL' || kind !== 'blocked') {
    return out;
  }
  const why = reason || out.findings.map((f) => f.problem).join('; ') || 'no reason given';
  return { ...out, kind, reason: why };
}

export class SwarmVerdict extends SwarmOptimize {
  async reviewMerge({ n, issue, tier }, merge, { stage, ran } = {}) {
    const T = this.t(n);
    const head = git(merge, 'rev-parse', 'HEAD');
    T.reviewHead = head;
    this.setStep(n, 'review');
    setStatus(this.cfg, n, 'In review');
    const rv = parseVerdict(JSON.stringify(await this.review({ n, issue, cwd: merge, tier, stage, ran })));
    delete T.reviewHead;
    if (git(merge, 'rev-parse', 'HEAD') !== head || git(merge, 'status', '--porcelain', '--untracked-files=no')) {
      this.emit(`#${n} reviewer changed the worktree; reset`);
      git(merge, 'reset', '--hard', head);
    }
    if (stage && rv.kind !== 'blocked' && !rv.unfinished) {
      T.reviewed = { ...T.reviewed, [stage.id]: { head, findings: rv.findings } };
    }
    if (rv.verdict === 'FAIL') {
      this.logRow(n, tier, rv);
    }
    for (const check of rv.skipped ?? []) {
      this.emit(`#${n} check not run: ${clip(check.replaceAll(/\r?\n/gu, ' '), 200)}`);
    }
    const count = rv.kind === 'blocked' ? 'blocked' : `${rv.findings.length} finding(s)`;
    this.emit(`#${n} reviewer ${rv.verdict}${rv.verdict === 'FAIL' ? `: ${count}` : ''}`);
    return rv;
  }

  logRow(n, tier, rv) {
    const failNote = () =>
      rv.kind === 'blocked' ? `blocked: ${rv.reason}` : rv.findings.map((f) => `${f.file}: ${f.problem}`).join('; ');
    const note = rv.verdict === 'PASS' ? clip(rv.commands.join('; '), 200) : clip(failNote(), 300);
    this.t(n).rows.push(
      `| #${n} | ${this.t(n).rounds} | ${tierName(tier)} | ${rv.verdict} | ${note.replaceAll('|', '/').replaceAll(/\r?\n/gu, ' ')} |`,
    );
  }

  async reviewStage(round, { stage, merge, ran }) {
    const rv = await this.reviewMerge(round, merge, { stage, ran });
    if (rv.verdict === 'PASS') {
      return rv;
    }
    if (rv.kind === 'blocked') {
      this.t(round.n).reviewBlocked = stage.id;
      const error = new StopError(rv.reason.replaceAll(/\r?\n/gu, ' '), 'blocked');
      error.review = true;
      throw error;
    }
    this.reviewFail(round.n, rv, stage);
    return false;
  }

  reviewFail(n, rv, stage) {
    const T = this.t(n);
    setStatus(this.cfg, n, 'In progress');
    const prev = new Set(T.findings.map((f) => `${f.file}|${f.problem}`));
    T.findings = rv.findings.map((f) => markRepeat(f, prev));
    this.history.recordFindings(T, T.findings);
    T.failRounds = (T.failRounds ?? 0) + 1;
    T.unfinished = Boolean(rv.unfinished);
    if (T.unfinished && optimizerConfig(this.cfg) && this.state.optimizer !== false && !T.triggered?.includes('size')) {
      this.history.closeRound(T, 'fail');
      this.save();
      return;
    }
    const soft = stage?.fail === 'soft' || T.findings.every((f) => f.size === 'small' && !f.repeat);
    softOrHardFail(T, soft, this.ladderOf(n));
    this.history.closeRound(T, soft ? 'soft' : 'fail', stage?.id);
    this.save();
  }
}
