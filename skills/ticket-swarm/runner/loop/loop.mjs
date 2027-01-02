import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getIssue, graphqlQuota, sync } from '../../../update-gh-board/board.mjs';
import { readJson } from '../files.mjs';
import { gc } from '../worktrees/gc.mjs';
import { realDeps, runDemo } from '../demo/demo.mjs';
import { onProof, settle } from '../demo/demo-gaps.mjs';
import { demonstratorOn } from '../demo/demo-setting.mjs';
import { RESUMABLE, tierKey } from '../ladder/ladder.mjs';
import { designOn, startDesign } from '../design/design.mjs';
import { git } from '../run-files/proc.mjs';
import { blockerElsewhere } from './blocker-code.mjs';
import { followBase } from '../pipeline/base-defs.mjs';
import { resolveFromCopy } from '../pipeline/pipeline-copy.mjs';
import { queueLine } from './queue-line.mjs';
import { rankGroup } from './queue-order.mjs';
import { runGraph } from './run-graph.mjs';
import { SwarmTicket } from './ticket.mjs';
import { loopWhile } from './loop-while.mjs';

const GITHUB_RESERVE = 500;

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
    this.scope = { parent, only };
    this.resumeStopped();
    for await (const _ of loopWhile()) {
      this.takeRetries(running);
      this.takeUndos();
      this.takeSlots();
      this.takeCosts();
      this.takeDrain();
      this.checkPause();
      this.followBase();
      const held = this.draining || this.paused;
      const short = !held && this.githubShort();
      const idle = held || short;
      const ready = idle ? [] : this.readyTickets(parent, only);
      if (parent && !idle) {
        this.demoTick(parent, demos);
      }
      const queue = idle ? [] : this.queue(ready, running, warned);
      while (running.size < this.sw.slots && queue.length > 0) {
        this.checkPause();
        if (this.paused) {
          break;
        }
        const n = queue.shift();
        running.set(n, this.runSlot(n, running));
      }
      this.joinPeers([...running.keys()]);
      if (running.size === 0 && (this.draining || !(this.paused || short))) {
        break;
      }
      const wait = new AbortController();
      await Promise.race([...running.values(), this.nextScan(this.paused ? 5e3 : 120e3, wait.signal)]);
      wait.abort();
    }
    await Promise.allSettled(demos);
    this.finish(warned);
    if (parent && !this.draining) {
      this.designJob(parent);
    }
  }

  githubShort() {
    const quota = graphqlQuota();
    const short = quota !== null && quota.remaining < GITHUB_RESERVE;
    if (short && !this.waitsForGithub) {
      const until = new Date(quota.resetAt).toTimeString().slice(0, 5);
      this.emit(`GITHUB quota low (${quota.remaining} left): no new ticket before ${until}; running agents go on`);
    }
    if (!short && this.waitsForGithub) {
      this.emit('GITHUB quota is back');
    }
    this.waitsForGithub = short;
    return short;
  }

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
        demos.add(this.demoAnswer(parent, c.number));
        if (!this.humans.has(c.number)) {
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

  async demoAnswer(parent, n) {
    const startDemo = () => {
      this.state.demos = { ...this.state.demos, [n]: null };
      this.save();
    };
    try {
      await settle(parent, `human-${n}`, { cfg: this.cfg, startDemo, log: (line) => this.emit(line) });
    } catch (error) {
      this.emit(`DEMO answer of p${parent} human-${n} not applied: ${error.message}`);
    }
  }

  async demoJob(parent, n) {
    try {
      const deps = await realDeps(this.cfg, parent);
      const proof = await runDemo({ cfg: this.cfg, parent, milestone: `human:${n}` }, deps);
      if (proof) {
        await onProof(proof, { cfg: this.cfg, log: (line) => this.emit(line) });
      }
    } catch (error) {
      this.emit(`DEMO error p${parent} human-${n}: ${error.message}`);
    }
  }

  designJob(parent, start = startDesign) {
    const head = designOn(this.cfg) ? branchHead(this.cfg.root, parent) : null;
    const landed = Object.values(this.state.tickets).some((T) => T.phase === 'done');
    if (!head || !landed || this.state.designed === head) {
      return;
    }
    this.state.designed = head;
    this.save();
    start(this.cfg, parent);
  }

  async nextScan(ms, signal) {
    const request = path.join(this.dir, `${this.key}.slots.json`);
    try {
      for await (const i of loopWhile((at) => ms - at * 1e3 > 0 && !readJson(request))) {
        await sleep(Math.min(ms - i * 1e3, 1e3), null, { signal });
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        throw error;
      }
    }
  }

  resumeStopped() {
    for (const [n, T] of Object.entries(this.state.tickets)) {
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
      this.humans = new Set(r.human);
      ({ ready } = r);
    }
    return only ?? ready;
  }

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

  issueReader() {
    const issues = new Map();
    return (n) => {
      if (!issues.has(n)) {
        issues.set(n, getIssue(this.cfg, n));
      }
      return issues.get(n);
    };
  }

  members(subTickets, read) {
    const { parent, only } = this.scope ?? {};
    const listed = only ?? (parent ? read(parent).children.map((c) => c.number) : []);
    return [...listed, ...subTickets];
  }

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
    if (issue.openBlockers?.length) {
      return false;
    }
    if ((!T || T.phase === 'new') && this.blockerCodeAway(n, issue, T?.base ?? this.base)) {
      return false;
    }
    if (T?.split) {
      return this.splitDone(n, read);
    }
    if (!this.hasUnit(n, issue, warned.unit)) {
      return false;
    }
    return Boolean(T?.answer) || this.hasModel(n, issue.item?.planned, warned.model);
  }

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
    if (tierKey(planned)) {
      return true;
    }
    if (!warned.has(n)) {
      warned.add(n);
      this.emit(`#${n} NEED planned model (delamain board planned ${n} <tier1|tier2|tier3>)`);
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
