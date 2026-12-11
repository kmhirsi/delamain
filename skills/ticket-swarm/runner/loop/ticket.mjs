// One swarm ticket: work rounds, the round merge, the gates and the review.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getIssue, setStatus } from '../../../update-gh-board/board.mjs';
import { SwitchError } from '../ladder/backup.mjs';
import { branchName } from './base.mjs';
import { StopError } from './errors.mjs';
import { routed, roleNote } from './findings.mjs';
import { namedFiles } from '../merge/gates.mjs';
import { ladderTier, tierName } from '../ladder/ladder.mjs';
import { checksFrom } from '../pipeline/pipeline.mjs';
import { profileEvents, resolveFromCopy } from '../pipeline/pipeline-copy.mjs';
import { settleWorkers, git, gitOk, cleanWorktree } from '../run-files/proc.mjs';
import { WORK_SCHEMA } from './schemas.mjs';
import { OptimizeSignalError } from './signal.mjs';
import { SwarmVerdict } from '../merge/verdict.mjs';
import { loopWhile } from './loop-while.mjs';

const STEP_NAMES = { coder: 'code', tester: 'test' };

/** Handoffs a ticket may make: past them, a worker's blocker stops it. */
const MAX_HANDOFFS = 2;

/** The step name of a work round that runs `roles`, in the order of `workers`; null when it runs none. */
function workStep(roles, workers) {
  const names = workers.filter((r) => roles.includes(r)).map((r) => STEP_NAMES[r] ?? r);
  return names.join('+') || null;
}

function workerLine(p, out) {
  const unmet = out.unmet.length > 0 ? ` | unmet: ${out.unmet.length}` : '';
  return `${git(p, 'rev-parse', '--short', 'HEAD')}: ${out.summary.split(/\r?\n/u)[0].slice(0, 160)}${unmet}`;
}

export class SwarmTicket extends SwarmVerdict {
  /**
   * Mark the ticket running, move it to In progress, resolve its pipeline and make the worktrees of its work
   * stage. A pipeline with no tester runs as `Tests: none`. Returns the issue.
   */
  async startTicket(n) {
    const T = this.t(n);
    const issue = getIssue(this.cfg, n);
    const pipeline = resolveFromCopy(this.state, this.sw, issue);
    this.setPipeline(n, pipeline);
    T.cut = T.phase === 'resume';
    T.phase = 'running';
    T.noTests = !this.workersOf(n, pipeline).some((a) => a.role === 'tester');
    await this.awaitProvider(n);
    this.providerFor(n); // a new attempt takes the run's priority Provider; a resumed one keeps its own
    this.save();
    setStatus(this.cfg, n, 'In progress');
    this.ensureBase(n);
    await this.ensureWorktrees(n, pipeline);
    return issue;
  }

  /**
   * True when the last round passed review and a stop then cut the landing (a failed log commit or squash).
   * No role work came after the PASS, so the ticket lands with no new round.
   */
  passedBeforeStop(n, merge, workers) {
    const T = this.t(n);
    return (
      T.cut &&
      /\| PASS \|/u.test(T.rows.at(-1) ?? '') &&
      workers.every((r) => gitOk(merge, 'merge-base', '--is-ancestor', branchName(n, r), 'HEAD'))
    );
  }

  /** Run ticket `n`: its rounds until it lands or is split, or the landing of a split ticket. */
  async runTicket(n) {
    if (this.t(n).split) {
      return this.finishSplit(n);
    }
    this.ticketRuns.add(n);
    try {
      for await (const _ of loopWhile()) {
        try {
          return await this.runRounds(n);
        } catch (error) {
          if (!(error instanceof SwitchError)) {
            throw error;
          }
          this.switchTicket(n, error);
        }
      }
    } finally {
      this.ticketRuns.delete(n);
    }
  }

  /**
   * Ticket `n` ran out of usage on its Provider: keep its work on refs named in the log, and start it again from
   * its base with a fresh ladder on Provider `to`. Its cost stays: it sums both attempts.
   */
  switchTicket(n, { from, to, why }) {
    const T = this.t(n);
    const kept = [];
    const at = Date.now();
    for (const role of this.allRoles(n)) {
      const p = this.wt(n, role);
      if (existsSync(path.join(p, '.git'))) {
        this.commitWip(n, p);
      }
      const wip = `refs/swarm/wip/${n}-${role}`;
      for (const [src, name] of [
        [`refs/heads/${branchName(n, role)}`, role],
        [wip, `${role}-wip`],
      ]) {
        if (gitOk(this.root, 'rev-parse', '--verify', '-q', src)) {
          const ref = `refs/swarm/switched/${n}-${from}-${at}/${name}`;
          git(this.root, 'update-ref', ref, src);
          gitOk(this.root, 'update-ref', '-d', wip);
          kept.push(ref);
        }
      }
    }
    this.removeWorktrees(n, { branches: true });
    this.history.closeRound(T, 'fail');
    const switches = [
      ...(T.switches ?? []),
      {
        from,
        to,
        why,
        at: new Date(at).toISOString(),
        refs: kept,
        rounds: T.rounds,
        history: T.history ?? [],
      },
    ];
    const keep = Object.fromEntries(
      ['cost', 'base', 'source', 'pipeline', 'noTests', 'fallback'].filter((k) => k in T).map((k) => [k, T[k]]),
    );
    const fresh = { phase: 'new', failures: 0, rounds: 0, rows: [], findings: [] };
    this.state.tickets[n] = { ...fresh, ...keep, provider: to, switches };
    this.save();
    this.emit(`#${n} SWITCH ${from} -> ${to} (${why}); old work kept on ${kept.join(', ') || 'no ref'}`);
  }

  async runRounds(n) {
    const T = this.t(n);
    const issue = await this.startTicket(n);
    // A rerun first finishes an optimizer answer that the tracker did not take.
    if (T.answer && this.applyPending(n)) {
      return;
    }
    const planned = issue.item?.planned;
    const workers = this.roles(n).filter((r) => r !== 'merge');
    const ladder = this.ladderOf(n);
    for (const line of profileEvents(T.noTests, this.pipelineOf(n).profile)) {
      this.emit(`#${n} ${line}`);
    }
    if (T.askSplit && (await this.splitAsked({ n, issue, tier: ladderTier(T, planned, ladder) }, workers))) {
      return;
    }
    let relaunch = routed(T.findings, workers, this.backOf(n));
    if (this.passedBeforeStop(n, this.wt(n, this.intRole(n)), workers)) {
      this.emit(`#${n} passed review before the stop: landing`);
      return this.land(n, issue, ladderTier(T, planned, ladder));
    }
    // A pause cut the workers of this round before a restart: the round goes on, it is not a new one.
    let held = T.cut && T.rounds > 0 && T.heldRound === T.rounds ? 'pause' : null;
    // A retried blocked review runs no work stage: the round goes on at its merge.
    let pending = (this.reopen(n, workers) || Boolean(T.reviewBlocked)) && !held;
    for await (const _ of loopWhile()) {
      const tier = ladderTier(T, planned, ladder);
      if (!tier) {
        throw new StopError('ladder exhausted', 'exhausted');
      }
      relaunch = await this.startRound(n, { tier, relaunch, held, pending });
      this.history.openRound(T, tier);
      this.save();
      const round = { n, issue, tier, pipeline: this.pipelineOf(n) };
      const outcome = await this.playRound(round, relaunch, workers);
      if (outcome === 'passed') {
        await this.pauseGate();
        return this.land(n, issue, tier);
      }
      if (await this.checkpoint(round, workers)) {
        return;
      }
      // A timeout cut the round: it goes on where it was.
      held = outcome === 'work' ? 'timeout' : null;
      pending = outcome === 'merge';
      relaunch = routed(T.findings, workers, this.backOf(n));
    }
  }

  /** The `back` of the check stage that failed last, with the `who` of the pipeline when that stage has none. */
  backOf(n) {
    const pipeline = this.pipelineOf(n);
    const failed = pipeline.stages.find((s) => s.id === this.t(n).failedStage);
    return { who: failed?.back?.who ?? pipeline.back?.who, recheck: failed?.back?.recheck ?? 'all' };
  }

  /** Count a new round, unless a cut one goes on. Returns the roles that run in it. */
  async startRound(n, { tier, relaunch, held, pending }) {
    const T = this.t(n);
    if (pending) {
      this.emit(`#${n} round ${T.rounds} resumes at the round merge`);
      return [];
    }
    if (held) {
      const left = relaunch.filter((r) => !T.roundDone?.includes(r));
      this.emit(`#${n} round ${T.rounds} resumes after the ${held}: ${left.join(' + ') || 'round merge'}`);
      return left;
    }
    await this.pauseGate();
    T.rounds++;
    this.save();
    this.emit(`#${n} round ${T.rounds} ${tierName(tier)}: ${relaunch.join(' + ')}`);
    return relaunch;
  }

  /**
   * Play one round. Returns 'passed' or 'failed', or the stage a timeout cut for the optimizer: 'work' (the
   * workers) or 'merge' (the round merge, gates and review). `round.pipeline` is the resolved pipeline of the
   * ticket (see `resolvePipeline`); its `work` stage gives the workers.
   */
  async playRound(round, relaunch, workers = this.roles(round.n, round.pipeline).filter((r) => r !== 'merge')) {
    const { n } = round;
    const T = this.t(n);
    if (round.pipeline) {
      this.setPipeline(n, round.pipeline);
    }
    let stage = 'work';
    try {
      const handoffs = await this.workRound(round, relaunch);
      T.cut = false;
      delete T.roundDone;
      delete T.heldRound;
      delete T.timedOutWork;
      if (handoffs.length > 0) {
        this.handOff(round, handoffs);
        return 'failed';
      }
      stage = 'merge';
      await this.holdBefore(n, 'gateHead');
      await this.roundMerge(round, workers);
      return (await this.roundPasses(round)) ? 'passed' : 'failed';
    } catch (error) {
      if (!(error instanceof OptimizeSignalError)) {
        throw error;
      }
      T.cut = false;
      T.timedOutWork = stage === 'work';
      this.save();
      return stage;
    }
  }

  /**
   * Between two rounds, when no agent of the ticket runs: start the optimizer when a trigger fires. True when
   * it split the ticket.
   */
  async checkpoint(round, workers, hit = this.dueTrigger(round.n)) {
    if (!hit) {
      return false;
    }
    // The integration branch takes the finished work first: it is the base of sub-tickets.
    await this.history.keepStage(this.t(round.n), async () => this.roundMerge(round, workers));
    return this.optimize(round, hit);
  }

  /** The optimizer run that the owner asked for. An exhausted ladder has no tier: the top one then stands for it. */
  async splitAsked(round, workers) {
    const { models, efforts } = this.ladderOf(round.n);
    const tier = round.tier ?? { model: models.at(-1), effort: efforts.at(-1) };
    const hit = { trigger: 'owner', reason: 'the owner asked for a split' };
    return this.checkpoint({ ...round, tier }, workers, hit);
  }

  /**
   * Hold a step on the integration branch while the run is paused. `mark` keeps its head in the state, so a
   * restart resumes at the round merge and loses no round.
   */
  async holdBefore(n, mark) {
    this.t(n)[mark] = git(this.wt(n, this.intRole(n)), 'rev-parse', 'HEAD');
    this.save();
    await this.pauseGate();
  }

  /** Run the round's workers side by side. */
  async workRound(round, relaunch) {
    const { n } = round;
    const timedOut = this.t(n).timedOutWork
      ? 'An earlier run timed out. Its work is committed on the branches (git log): check it, finish it, and commit after each small step.\n'
      : '';
    const workers = this.workersOf(n).map((a) => a.role);
    const noteOf = (role) => timedOut + roleNote(this.t(n), role, { relaunch, workers });
    await this.takeBase(round);
    const tip = git(this.wt(n, this.intRole(n)), 'rev-parse', 'HEAD');
    const [blockers, handoffs] = [[], []];
    this.setStep(n, workStep(relaunch, workers));
    const jobs = relaunch.map(async (role) =>
      this.runWorker(round, { role, tip, note: noteOf(role), blockers, handoffs }),
    );
    await settleWorkers(jobs, blockers);
    return handoffs;
  }

  /**
   * From round 2, merge the base into the integration branch when it moved since the last round merge (a sibling
   * ticket landed, or a tooling fix reached it): the workers reset to that tip, so they start from the current base.
   * This holds for a retry of a stopped ticket too. Only uncommitted work a cut left in the integration worktree waits:
   * `prepare` keeps it, and the round merge takes the base.
   */
  async takeBase({ n, issue, tier }) {
    const T = this.t(n);
    const int = this.wt(n, this.intRole(n));
    const keepsWip = T.cut && Boolean(git(int, 'status', '--porcelain'));
    if (T.rounds <= 1 || keepsWip || gitOk(int, 'merge-base', '--is-ancestor', this.baseOf(n), 'HEAD')) {
      return;
    }
    cleanWorktree(int);
    await this.mergeBranch({ n, tier, issue, ref: this.baseOf(n), side: 'base' });
    this.emit(`#${n} round ${T.rounds}: took the new commits of ${this.baseOf(n)}`);
  }

  /**
   * The other workers of ticket `n` that own a file the `blocker` of `role` names: the fix is theirs, so the
   * ticket goes on. None after `MAX_HANDOFFS`: a handoff that comes back is a real stop.
   */
  handoffTo(n, role, blocker) {
    if ((this.t(n).handoffs ?? 0) >= MAX_HANDOFFS) {
      return [];
    }
    const workers = new Set(this.workersOf(n).map((a) => a.role));
    const owners = namedFiles(blocker, this.wt(n, role)).map((f) => this.ownerOf(n, f));
    return [...new Set(owners)].filter((o) => o && o !== role && workers.has(o));
  }

  /** A worker handed its blocker off: a FAIL round whose findings go to the owners. It costs no tier. */
  handOff({ n, tier }, handoffs) {
    const T = this.t(n);
    T.handoffs = (T.handoffs ?? 0) + 1;
    T.findings = handoffs.flatMap((h) =>
      h.to.map((role) => ({
        role,
        file: '(handoff)',
        problem: `The ${h.role} cannot fix this in the files it owns; it is yours: ${h.text}`,
      })),
    );
    const note = handoffs.map((h) => `${h.role} -> ${h.to.join('+')}`).join('; ');
    T.rows.push(`| #${n} | ${T.rounds} | ${tierName(tier)} | FAIL | handoff: ${note} |`);
    this.history.recordFindings(T, T.findings);
    this.history.closeRound(T, 'soft', 'handoff');
    this.save();
  }

  async runWorker({ n, issue, tier }, { role, tip, note, blockers, handoffs }) {
    const p = this.wt(n, role);
    const keptText = this.prepare(n, p, tip);
    await this.relinkDeps(n, p);
    const prompt = this.facts({ n, issue, role, tier, extra: keptText + note });
    const worker = this.workersOf(n).find((a) => a.role === role);
    const agent = worker?.agent ?? `swarm-${role}`;
    // A worker that shares an agent definition with another one writes its own stream file.
    const part = agent === `swarm-${role}` ? undefined : role;
    const out = await this.agent({
      role: agent,
      as: role,
      n,
      cwd: p,
      tier,
      prompt,
      schema: WORK_SCHEMA,
      part,
    });
    const to = out.blocker ? this.handoffTo(n, role, out.blocker) : [];
    if (out.blocker && worker?.owns === 'tests') {
      // A failing test is the coder's work, not a stop: the reviewer sends it back as a finding.
      this.emit(`#${n} tester note: ${out.blocker.slice(0, 200)}`);
    } else if (to.length > 0) {
      handoffs.push({ role, to, text: out.blocker });
      this.emit(`#${n} ${role} hands off to ${to.join(' + ')}: ${out.blocker.slice(0, 200)}`);
    } else if (out.blocker) {
      blockers.push(`${role} blocker: ${out.blocker}`);
      return;
    }
    const T = this.t(n);
    T.roundDone = [...(T.roundDone ?? []), role];
    this.save();
    // The merge takes only commits, and the next round resets the worktree.
    this.commitWip(n, p);
    this.emit(`#${n} ${role} ${workerLine(p, out)}`);
  }

  /** Round merge in the order of the `merge` stage. The default: base first (keeps the review honest), coder, tester. */
  async roundMerge({ n, issue, tier }, workers) {
    const int = this.intRole(n);
    const merge = this.wt(n, int);
    this.setStep(n, 'merge');
    cleanWorktree(merge);
    const order = this.pipelineOf(n).stages.find((s) => s.kind === 'merge')?.order ?? [];
    const sides = new Set([...order.filter((r) => r === 'base' || workers.includes(r)), 'base', ...workers]);
    for await (const side of [...sides].filter((r) => r !== int)) {
      if (side === 'base') {
        await this.mergeBranch({ n, tier, issue, ref: this.baseOf(n), side });
      } else if (!gitOk(merge, 'merge-base', '--is-ancestor', branchName(n, side), 'HEAD')) {
        // Merge each role branch the integration branch does not hold yet (covers commits of an interrupted run).
        await this.mergeBranch({ n, tier, issue, ref: branchName(n, side), side });
      }
    }
    await this.relinkDeps(n, merge);
  }

  /**
   * The check stages of the resolved pipeline, in the order of its `stages`: each `gates` and `review` stage.
   * The first FAIL ends the round. True on a PASS of all; else the ticket holds the findings for the next round.
   * With `recheck: from-failed` on the stage that failed last, the round starts at that stage: the history
   * records the skipped ones.
   */
  async roundPasses(round) {
    const { n } = round;
    const T = this.t(n);
    const merge = this.wt(n, this.intRole(n));
    const all = (round.pipeline ?? this.pipelineOf(n)).stages;
    // A retry of a blocked review starts at the blocked stage.
    const stages = T.reviewBlocked
      ? checksFrom(all, T.reviewBlocked, 'from-failed')
      : checksFrom(all, T.failedStage ?? null, this.backOf(n).recheck);
    const skipped = checksFrom(all, null, 'all').filter((s) => !stages.includes(s));
    this.history.resetGates(T);
    this.history.recordSkipped(
      T,
      skipped.map((s) => s.id),
    );
    const ran = [];
    const commands = [];
    const findings = [];
    for await (const stage of stages) {
      const passed =
        stage.kind === 'gates'
          ? await this.gateStage(round, stage, merge)
          : await this.reviewStage(round, { stage, merge, ran });
      if (!passed) {
        delete T.reviewBlocked;
        T.failedStage = stage.id;
        this.save();
        return false;
      }
      if (stage.kind === 'gates') {
        ran.push(...(stage.commands ?? []));
      } else {
        commands.push(...passed.commands);
        findings.push(...passed.findings);
      }
    }
    this.logRow(n, round.tier, { verdict: 'PASS', commands });
    T.commands = [...ran.map((c) => `${c}: ok (runner)`), ...commands];
    this.history.recordFindings(T, findings);
    delete T.failedStage;
    delete T.reviewBlocked;
    this.history.closeRound(T, 'pass');
    this.save();
    return true;
  }
}
