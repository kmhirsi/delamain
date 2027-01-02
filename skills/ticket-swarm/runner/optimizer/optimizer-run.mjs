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

const OPTIMIZER_TIER = { model: 'tier2', effort: 'medium' };

const optimizerCost = (T) =>
  (T.attempts ?? []).filter((a) => a.role === 'optimizer').reduce((sum, a) => sum + (a.cost ?? 0), 0);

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

const FINDING_CHARS = 600;

const findingLine = ({ role, severity, text }) => {
  const line = text.replace(/\s+/g, ' ').trim();
  const short = line.length > FINDING_CHARS ? `${line.slice(0, FINDING_CHARS)}…` : line;
  return `- ${[role, severity].filter(Boolean).join(', ')}: ${short}`;
};

function findingsOf(T) {
  const rounds = (T.history ?? []).map(({ round, tier, stage, findings }) => {
    const lines = findings.length > 0 ? findings.map(findingLine) : ['- no findings'];
    return [`Round ${round} (${tierName(tier)}, ended at: ${stage ?? 'build'}):`, ...lines].join('\n');
  });
  return rounds.length > 0 ? `<findings>\n${rounds.join('\n')}\n</findings>\n` : '';
}

export class SwarmOptimize extends SwarmLand {
  tracker = null;

  async optimize(round, hit) {
    const { n, tier } = round;
    const T = this.t(n);
    T.triggered = [...(T.triggered ?? []), hit.trigger];
    this.setStep(n, null);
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
    delete T.askSplit;
    if (!answer) {
      return false;
    }
    T.answer = { answer, numbers, tier, event: { ...event, costUsd: optimizerCost(T) - spent } };
    this.save();
    return this.applyPending(n);
  }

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
${findingsOf(this.t(n))}`;
  }

  applyPending(n) {
    const T = this.t(n);
    const { answer, numbers, tier, event } = T.answer;
    let out;
    try {
      const tracker = this.tracker ?? ghTracker(this.cfg);
      if (!T.answer.before) {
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
      T.restart = { model: asTier(answer.model.toLowerCase()), at: T.failures };
    }
    this.save();
    if (!out.applied || answer.action !== 'split') {
      return false;
    }
    this.takeSplit(n, out.children, tier);
    return true;
  }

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
    this.history.closeRound(T, 'fail', T.timedOutWork ? 'build' : undefined);
    this.setStep(n, null);
    this.saveWip(n);
    this.removeWorktrees(n, { branches: false });
    this.emit(`#${n} split into ${children.map((c) => `#${c}`).join(' ')}, base ${base}`);
  }

  ensureBase(n) {
    const base = this.baseOf(n);
    if (base !== this.base && !gitOk(this.root, 'rev-parse', '--verify', `refs/heads/${base}`)) {
      git(this.root, 'branch', base, this.base);
    }
  }

  splitDone(n, read = (child) => getIssue(this.cfg, child)) {
    return this.t(n).split.children.every((child) => read(child).state !== 'OPEN');
  }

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
      throw critical(`gate failed after the sub-tickets: ${failed.cmd}\n${failed.tail.slice(0, 1600)}`);
    }
    await this.pauseGate();
    return this.land(n, issue, tier);
  }
}
