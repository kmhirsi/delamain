import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getIssue } from '../../../update-gh-board/board.mjs';
import { SwarmBase } from '../loop/base.mjs';
import { EFFORTS, TIERS, ladderTier, tierKey } from '../ladder/ladder.mjs';
import { opt } from './options.mjs';
import { MERGE_SCHEMA, WORK_SCHEMA } from '../loop/schemas.mjs';
import { SwarmTicket } from '../loop/ticket.mjs';
import { readPause } from '../pause/pause.mjs';

const LIFT = {
  user: 'only the owner resumes it',
  orchestrator: 'resume the run first',
};

export const DEBUG_ROLES = ['coder', 'tester', 'merger'];

function ladderOr(T, planned, ladder) {
  const p = tierKey(planned) ?? String(planned).toLowerCase();
  const tier = tierKey(planned) || T.restart ? ladderTier(T, p, ladder) : null;
  return tier ?? { model: ladder.models.at(-1), effort: ladder.efforts[0] };
}

class SwarmDebug extends SwarmTicket {
  chosen = {};
  costs = 0;

  agentTier(role, tier, who) {
    return { ...super.agentTier(role, tier, who), ...this.chosen };
  }

  readOnly = true;

  addCost(n, usd) {
    const name = `${this.key}.cost-${n}-${process.pid}-${++this.costs}.json`;
    writeFileSync(path.join(this.dir, name), JSON.stringify({ n, usd }));
    if (!this.runnerLive()) {
      new SwarmBase(this.cfg, this.key).takeCosts();
    }
  }

  debuggable(n) {
    const T = this.state.tickets[n];
    if (!T) {
      throw new Error(`debug: #${n} is not a ticket of run ${this.key}`);
    }
    if (T.phase === 'done' || T.phase === 'closed') {
      throw new Error(`debug: #${n} is ${T.phase}`);
    }
    if (this.runnerLive() && (T.phase === 'running' || T.phase === 'resume')) {
      throw new Error(`debug: the live run works on #${n}`);
    }
    if (this.debugging(n)) {
      throw new Error(`debug: an agent already works on #${n}`);
    }
    const pause = readPause(this.dir, this.key, new Date());
    if (pause && pause.by !== 'auto') {
      const whose = pause.by === 'user' ? 'the owner paused' : 'you paused';
      throw new Error(`debug: ${whose} ${this.key}, so no agent may start; ${LIFT[pause.by]}`);
    }
    return T;
  }

  async debugTicket(n, request) {
    const T = this.debuggable(n);
    const lock = path.join(this.dir, `${this.key}.debug-${n}.json`);
    writeFileSync(lock, JSON.stringify({ pid: process.pid }));
    const timer = setInterval(() => this.checkPause(), 1e3);
    try {
      await this.debugRun(n, T, request);
    } catch (error) {
      this.emit(`#${n} debug ${request.role} failed: ${error.message.split('\n')[0].slice(0, 300)}`);
      throw error;
    } finally {
      clearInterval(timer);
      rmSync(lock, { force: true });
    }
  }

  async debugRun(n, T, { role, prompt }) {
    const issue = getIssue(this.cfg, n);
    if (issue.state !== 'OPEN') {
      throw new Error(`#${n} is closed`);
    }
    T.noTests ??= /^Tests:\s*none\b/imu.test(issue.body ?? '');
    const part = role === 'merger' ? 'merge' : role;
    if (!this.roles(n).includes(part)) {
      throw new Error(`#${n} has no ${role} worktree (Tests: none)`);
    }
    await this.ensureWorktrees(n);
    const tier = { ...ladderOr(T, issue.item?.planned, this.ladderOf(n)), ...this.chosen };
    const extra = `This is a debug run that the owner started. Commit the work that you change.
Guidance from the owner:
${prompt}
`;
    const out = await this.agent({
      role: `swarm-${role}`,
      n,
      cwd: this.wt(n, part),
      tier,
      prompt: this.facts({ n, issue, role: part, tier, extra }),
      schema: role === 'merger' ? MERGE_SCHEMA : WORK_SCHEMA,
      part: 'debug',
    });
    const blocker = out.blocker ? ` | blocker: ${out.blocker}` : '';
    const summary = `${out.summary}${blocker}`.replaceAll(/\r?\n/gu, ' ');
    this.emit(`#${n} debug ${role}: ${summary.slice(0, 300)}`);
  }
}

function choice(a, name, list) {
  const value = opt(a, name);
  if (a.includes(name) && !list.includes(value)) {
    throw new Error(`debug: ${name} must be one of ${list.join(', ')}`);
  }
  return value;
}

function tierChoice(a) {
  const value = opt(a, '--model');
  if (a.includes('--model') && !tierKey(value)) {
    throw new Error(`debug: --model must be one of ${TIERS.join(', ')}`);
  }
  return value ? tierKey(value) : value;
}

export async function debug(cfg, [key, count, ...a]) {
  const n = Number(count);
  const prompt = opt(a, '--prompt', '').trim();
  if (!key || !n || !prompt) {
    throw new Error('debug needs a run key, a ticket and a text, like: debug p115 120 --prompt "..."');
  }
  const role = choice(a, '--role', DEBUG_ROLES) ?? 'coder';
  const model = tierChoice(a);
  const effort = choice(a, '--effort', EFFORTS);
  const swarm = new SwarmDebug(cfg, key);
  swarm.chosen = { ...(model && { model }), ...(effort && { effort }) };
  await swarm.debugTicket(n, { role, prompt });
}
