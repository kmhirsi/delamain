// The run loop: keep the slots filled until no ticket is left to run.
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getIssue, sync } from '../../../update-gh-board/board.mjs';
import { readJson } from '../files.mjs';
import { gc } from '../worktrees/gc.mjs';
import { realDeps, runDemo } from '../demo/demo.mjs';
import { demonstratorOn } from '../demo/demo-setting.mjs';
import { MODELS, RESUMABLE } from '../ladder/ladder.mjs';
import { git } from '../run-files/proc.mjs';
import { blockerElsewhere } from './blocker-code.mjs';
import { followBase } from '../pipeline/base-defs.mjs';
import { resolveFromCopy } from '../pipeline/pipeline-copy.mjs';
import { queueLine } from './queue-line.mjs';
import { rankGroup } from './queue-order.mjs';
import { runGraph } from './run-graph.mjs';
import { SwarmTicket } from './ticket.mjs';
import { loopWhile } from './loop-while.mjs';

/**
 * True when the Human child `issue` is ready (open, no open blocker), the demonstrator is on, and no demo has
 * shown it at `head` yet: `state.demos` keeps the head each Human ticket was last demonstrated at.
 * A demo shows built work, so the ticket must be blocked by one of `siblings` (the parent's children): a Human
 * ticket with no such blocker is an owner action or a gate (land a PR, catch up), with nothing built to show.
 */
export function demoDue(state, issue, { on, head, siblings }) {
  if (!on || !head || issue.state !== 'OPEN' || issue.item?.planned !== 'Human') {
    return false;
  }
  if (issue.openBlockers?.length) {
    return false;
  }
  if (!(issue.blockers ?? []).some((b) => siblings?.has(b.number))) {
    return false;
  }
  return state?.demos?.[issue.n] !== head;
}

/** The commit `parent/<n>` points at in `root`, or null when there is none. */
function branchHead(root, parent) {
  try {
    return String(git(root, 'rev-parse', `parent/${parent}^{commit}`) ?? '').trim() || null;
  } catch {
    return null;
  }
}

export class Swarm extends SwarmTicket {
  async loop({ parent, only }) {
    const running = new Map();
    const warned = { model: new Set(), unit: new Set() };
    const demos = new Set();
    this.scope = { parent, only }; // the members of the run, for the queue order
    this.resumeStopped();
    for await (const _ of loopWhile()) {
      this.takeRetries(running);
      this.takeUndos(); // before the queue: it may take sub-tickets out of the run
      this.takeSlots();
      this.takeCosts();
      this.takeDrain();
      this.checkPause();
      this.followBase();
      const idle = this.draining || this.paused;
      if (parent && !idle) {
        this.demoTick(parent, demos);
      }
      const queue = idle ? [] : this.queue(this.readyTickets(parent, only), running, warned);
      while (running.size < this.sw.slots && queue.length > 0) {
        this.checkPause();
        if (this.paused) {
          break;
        }
        const n = queue.shift();
        running.set(n, this.runSlot(n, running));
      }
      this.joinPeers([...running.keys()]); // after the first queue scan: the run knows its tickets
      // A paused run stays alive with nothing to do, until the resume.
      if (running.size === 0 && (this.draining || !this.paused)) {
        break;
      }
      const wait = new AbortController();
      await Promise.race([...running.values(), this.nextScan(this.paused ? 5e3 : 120e3, wait.signal)]);
      wait.abort();
    }
    await Promise.allSettled(demos); // a demo that runs ends before the run does
    this.finish(warned);
  }

  /** Starts a demo at each ready Human child of `parent` whose head no demo has shown yet (switch on only). */
  demoTick(parent, demos) {
    const on = demonstratorOn(this.cfg);
    const head = on ? branchHead(this.cfg.root, parent) : null;
    if (!head) {
      return;
    }
    try {
      const children = getIssue(this.cfg, parent).children ?? [];
      const siblings = new Set(children.map((c) => c.number));
      for (const c of children) {
        if (c.state !== 'OPEN') {
          continue;
        }
        const issue = getIssue(this.cfg, c.number);
        if (demoDue(this.state, issue, { on, head, siblings })) {
          this.state.demos = { ...this.state.demos, [issue.n]: head };
          this.save();
          demos.add(this.demoJob(parent, issue.n));
        }
      }
    } catch (error) {
      this.emit(`DEMO not started for p${parent}: ${error.message}`);
    }
  }

  async demoJob(parent, n) {
    try {
      await runDemo({ cfg: this.cfg, parent, milestone: `human:${n}` }, await realDeps(this.cfg, parent));
    } catch (error) {
      this.emit(`DEMO error p${parent} human-${n}: ${error.message}`);
    }
  }

  /** Waits up to `ms` for the next queue scan; a slot request ends the wait within a second. */
  async nextScan(ms, signal) {
    const request = path.join(this.dir, `${this.key}.slots.json`);
    try {
      // `readJson` gives nothing for a file that is still being written.
      for await (const i of loopWhile((at) => ms - at * 1e3 > 0 && !readJson(request))) {
        await sleep(Math.min(ms - i * 1e3, 1e3), null, { signal });
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        throw error;
      }
    }
  }

  /** A critical or permission stop keeps its worktrees; a rerun resumes it once the cause is fixed. */
  resumeStopped() {
    for (const [n, T] of Object.entries(this.state.tickets)) {
      // A crashed runner leaves its last step in the state; no step runs now.
      T.step = null;
      T.stepAt = null;
      if (RESUMABLE.has(T.phase)) {
        T.phase = 'resume';
        delete T.reason;
        this.emit(`#${n} resuming at round ${T.rounds + 1}`);
      }
    }
    this.save();
  }

  async runSlot(n, running) {
    try {
      await this.runTicket(n);
    } catch (error) {
      this.stop(n, error);
    } finally {
      running.delete(n);
    }
  }

  readyTickets(parent, only) {
    let ready = [];
    if (parent) {
      const r = sync(this.cfg, parent);
      for (const m of r.moves) {
        this.emit(`board ${m}`);
      }
      ({ ready } = r);
    }
    return only ?? ready; // `canStart` drops the closed ones
  }

  /**
   * The tickets that can start now: resumed ones first, then split ones and sub-tickets, then the ready ones.
   * Inside each group, the one with the most open tickets waiting on it comes first.
   */
  queue(ready, running, warned) {
    const tickets = Object.entries(this.state.tickets);
    const numbers = (test) => tickets.filter(([, T]) => test(T)).map(([n]) => Number(n));
    const resume = numbers((T) => T.phase === 'resume');
    const split = numbers((T) => T.phase === 'split' || (T.source && T.phase === 'new'));
    const read = this.issueReader();
    const seen = new Set();
    const groups = [resume, split, ready].map((group) => {
      const fresh = [...new Set(group)].filter((n) => !seen.has(n));
      for (const n of fresh) {
        seen.add(n);
      }
      return fresh.filter((n) => !running.has(n) && !this.debugging(n) && this.canStart(n, warned, read));
    });
    const graph = runGraph(
      this.members(
        numbers((T) => T.source),
        read,
      ),
      read,
    );
    const order = groups.flatMap((group) => rankGroup(group, graph));
    this.logOrder(groups.flat(), order, graph);
    return order;
  }

  /** getIssue that reads each issue once, for one queue scan. */
  issueReader() {
    const issues = new Map();
    return (n) => {
      if (!issues.has(n)) {
        issues.set(n, getIssue(this.cfg, n));
      }
      return issues.get(n);
    };
  }

  /** The issue numbers of the run: the only list or the children of the parent, plus the sub-tickets. */
  members(subTickets, read) {
    const { parent, only } = this.scope ?? {};
    const listed = only ?? (parent ? read(parent).children.map((c) => c.number) : []);
    return [...listed, ...subTickets];
  }

  /** Logs the queue when ranking changed its order and the line is not the last one logged. */
  logOrder(unsorted, order, graph) {
    if (order.every((n, i) => n === unsorted[i])) {
      return;
    }
    const line = queueLine(order, graph);
    if (line !== this.lastQueueLine) {
      this.lastQueueLine = line;
      this.emit(line);
    }
  }

  canStart(n, warned, read = this.issueReader()) {
    const T = this.state.tickets[n];
    if (T && !['new', 'resume', 'split'].includes(T.phase)) {
      return false;
    }
    const issue = read(n);
    if (issue.state !== 'OPEN') {
      if (T) {
        T.phase = 'closed';
        this.save();
        this.emit(`#${n} closed outside the swarm; not run`);
      }
      return false;
    }
    // A resumed or retried ticket waits for its open blockers too, like a ready one.
    if (issue.openBlockers?.length) {
      return false;
    }
    // Only a ticket that has not started: one in flight already works without that code.
    if ((!T || T.phase === 'new') && this.blockerCodeAway(n, issue, T?.base ?? this.base)) {
      return false;
    }
    // A split ticket waits for its sub-tickets and runs no ladder.
    if (T?.split) {
      return this.splitDone(n, read);
    }
    if (!this.hasUnit(n, issue, warned.unit)) {
      return false;
    }
    // A kept optimizer answer may have set the planned model to Parent already.
    return Boolean(T?.answer) || this.hasModel(n, issue.item?.planned, warned.model);
  }

  /**
   * True while a closed blocker of `n` has its code on another parent branch only (`blocker-code.mjs`): the
   * ticket waits until that parent lands and this base catches up. Logged once per ticket and blocker.
   */
  blockerCodeAway(n, issue, base) {
    this.blockerWaits ??= new Set();
    let away = false;
    for (const b of issue.blockers ?? []) {
      if (b.state !== 'CLOSED') {
        continue;
      }
      const where = blockerElsewhere(this.root, b.number, base);
      if (where.length === 0) {
        continue;
      }
      away = true;
      const key = `${n}<${b.number}`;
      if (!this.blockerWaits.has(key)) {
        this.blockerWaits.add(key);
        this.emit(
          `#${n} waits: blocker #${b.number} is closed but its code is on ${where.join(', ')}, not ${base}; ` +
            `merge that parent, then catch up ${base}`,
        );
      }
    }
    return away;
  }

  /** Take the agents and units that the base branch added since the last scan (`base-defs.mjs`). */
  followBase() {
    const was = this.state.defsHead;
    const lines = followBase(this.state, this);
    if (this.state.defsHead !== was) {
      this.save();
    }
    for (const line of lines) {
      this.emit(line);
    }
  }

  /** False, with one `NEED unit` line, when the `Unit:` line of `issue` names no unit of the run's pipeline. */
  hasUnit(n, issue, warned) {
    const { unknownUnit } = resolveFromCopy(this.state, this.sw, issue);
    if (unknownUnit === undefined) {
      warned.delete(n);
      return true;
    }
    if (!warned.has(n)) {
      warned.add(n);
      this.emit(`#${n} NEED unit ${unknownUnit}`);
    }
    return false;
  }

  hasModel(n, planned, warned) {
    if (planned && MODELS.includes(planned.toLowerCase())) {
      return true;
    }
    if (!warned.has(n)) {
      warned.add(n);
      this.emit(`#${n} NEED planned model (board.mjs planned ${n} <Haiku|Sonnet|Opus>)`);
    }
    return false;
  }

  finish(warned) {
    this.takeCosts();
    const ts = Object.entries(this.state.tickets).map(
      ([n, T]) => `#${n} ${T.phase}${T.phase === 'done' ? ` ${T.commit?.slice(0, 8)} r${T.rounds}` : ''}`,
    );
    this.emit(`FINISHED: ${ts.join(', ') || 'nothing to run'}`);
    for (const [what, tickets] of [
      ['planned model', warned.model],
      ['unit', warned.unit],
    ]) {
      if (tickets.size > 0) {
        this.emit(`waiting on ${what}: ${[...tickets].map((n) => `#${n}`).join(' ')}`);
      }
    }
    for (const line of gc(this.cfg)) {
      this.emit(`gc: ${line}`);
    }
  }
}
