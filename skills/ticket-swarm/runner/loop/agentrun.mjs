import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { comment, readMark, textRule } from '../../../update-gh-board/board.mjs';
import { pushNowhere } from '../../private/push-nowhere.mjs';
import { shareDocs } from '../../private/sync.mjs';
import { providerEnv } from '../../providers/index.mjs';
import { AgentGate } from './agent-gate.mjs';
import { agentSeat } from '../commands/lock.mjs';
import { RUN_ENV } from '../commands/lockrecord.mjs';
import { machinesServe } from '../machines/store.mjs';
import { retestAt } from '../files.mjs';
import { agentRootsOf } from '../pipeline/base-defs.mjs';
import { SELF } from './agents.mjs';
import { branchName } from './base.mjs';
import { StopError, critical } from './errors.mjs';
import { changedSince, snapshotRepo, withoutOthersMoves } from '../pause/guard.mjs';
import { agentTier as tierOfAgent, tierName } from '../ladder/ladder.mjs';
import { quickGates } from '../merge/gate-progress.mjs';
import { liveBases, pidAlive } from '../pause/peers.mjs';
import { SwarmTriggers } from '../optimizer/optimizer-gate.mjs';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { sh, git } from '../run-files/proc.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { appendUsage } from '../../agent-streams/usage/ledger.mjs';
import { loopWhile } from './loop-while.mjs';

const SEAT_SPARE_MIN = 10;
const TEST_ROLES = new Set(['coder', 'tester', 'reviewer']);
const PRIVATE_DOCS_LINE =
  'Private mode: the map, stories, glossary, journeys/stories and docs/agents, adr, design and mockups that git ignores are private. Edit them where they are and never add them to git.\n';

function keepOld(file, old, name) {
  const found = statSync(file, { throwIfNoEntry: false });
  if (!found?.size) {
    return;
  }
  try {
    mkdirSync(old, { recursive: true });
    renameSync(file, path.join(old, `${name}.${Math.round(found.mtimeMs)}.jsonl`));
  } catch {}
}

function readResultFile(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function failureText(r, s) {
  if (r.timedOut) {
    return 'timed out';
  }
  return (s.resultText || r.err || r.out).trim().split(/\r?\n/u).slice(-3).join(' | ').slice(0, 300);
}

function streamSink(file, onLimit, parse) {
  let rest = '';
  return (d) => {
    appendFileSync(file, d);
    const lines = (rest + d).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines.filter((l) => l.includes('"rate_limit_event"'))) {
      try {
        onLimit(parse(line).limit);
      } catch (error) {
        console.error(`usage reading not taken: ${error.message}`);
      }
    }
  };
}

export class SwarmAgents extends SwarmTriggers {
  agentTier(role, tier, { n, as } = {}) {
    const name = as ?? role.replace(/^swarm-/u, '');
    const entry = this.pipelineOf(n)
      .stages.flatMap((s) => s.agents ?? [])
      .find((a) => a.role === name);
    const effort = (role === 'swarm-coder' && process.env.SWARM_EFFORT) || tier.effort;
    return tierOfAgent(entry, this.ladderOf(n), { model: tier.model, effort }, name);
  }

  agentArgs(role, tier, { schema, ...who }) {
    const { model, effort } = this.agentTier(role, tier, who);
    const provider = this.providerFor(who.n);
    return provider.workerArgs({
      root: this.root,
      agentRoots: agentRootsOf(this.state, this),
      role,
      model,
      effort,
      schema,
      permissionMode: this.sw.permissionMode,
      settings: this.settingsOf(provider),
      allow: this.sw.allow,
      cfg: this.cfg,
    });
  }

  newStreamFile(n, role, part) {
    const dir = path.join(this.dir, this.key);
    mkdirSync(dir, { recursive: true });
    const name = [n, role.replace(/^swarm-/u, ''), part].filter(Boolean).join('-');
    const file = path.join(dir, `${name}.jsonl`);
    keepOld(file, path.join(dir, 'old'), name);
    writeFileSync(file, '');
    return file;
  }

  async agent(options) {
    if (options.role === 'swarm-optimizer') {
      return this.runAgent(options);
    }
    this.gate ??= new AgentGate(() => this.sw.slots);
    const release = await this.gate.take();
    const seat = { leave: () => null };
    try {
      return await this.runAgent(options, seat);
    } finally {
      seat.leave();
      release();
    }
  }

  async runAgent({ role, n, cwd, tier, prompt, schema, part, as }, seat = null) {
    const { model, effort } = this.agentTier(role, tier, { n, as });
    const provider = this.providerFor(n);
    const bin = this.binOf(provider);
    const prepared = provider.prepareRun
      ? provider.prepareRun({
          root: this.root,
          agentRoots: agentRootsOf(this.state, this),
          cwd,
          dir: this.dir,
          key: this.key,
          n,
          role,
          part,
          model,
          effort,
          prompt,
          schema,
          permissionMode: this.sw.permissionMode,
          settings: this.settingsOf(provider),
          allow: this.sw.allow,
          cfg: this.cfg,
        })
      : null;
    const args = prepared?.args ?? this.agentArgs(role, tier, { schema, n, as });
    const basePrompt = prepared?.prompt ?? prompt;
    const env = {
      ...pushNowhere(cwd, providerEnv(provider, prepared?.env) ?? hostFreeEnv(process.env)),
      DELAMAIN_REMOTE: 'off',
      [RUN_ENV]: this.key,
    };
    const toInput = prepared?.input ?? ((text) => text);
    const resultOutPath = prepared?.resultOutPath ?? null;
    const limit = { who: `#${n} ${role}`, why: '', waits: 0, waited: '' };
    let ask = basePrompt;
    let extra = 3;
    let attempt = 1;
    let limitWaitMs = 0;
    this.syncPrivate(n, this.root, cwd);
    for await (const _ of loopWhile(() => attempt <= 2)) {
      await this.readStaleUsage(n);
      limitWaitMs += await this.takeSeat(n, role, seat, () => this.holdStart(n, role, provider.id, limit));
      const head = git(cwd, 'rev-parse', 'HEAD');
      const file = this.newStreamFile(n, role, part);
      if (resultOutPath) {
        rmSync(resultOutPath, { force: true });
      }
      const onOut = streamSink(
        file,
        (info) => this.noteLimit(info, provider),
        (line) => provider.parseStream(line),
      );
      const timeoutMs = this.sw.agentTimeoutMin * 60e3;
      const before = this.guardSnapshot(n, role);
      const began = Date.now();
      const options = { cwd, input: toInput(ask), timeoutMs, onOut, env, provider, bin };
      const r = await this.runCli(file, args, options, resultOutPath).finally(() => seat?.leave());
      this.syncPrivate(n, cwd, this.root);
      this.reportChanges(n, role, before);
      this.reportEnded(n, role, r);
      this.logUsage(r.out, { ticket: n, role, tier, as, limitWaitMs });
      limitWaitMs = 0;
      const s = this.takeResult({ n, role, tier, as, began, resultOutPath }, r);
      if (r.code === 0 && s.structured && !s.isError) {
        return this.accept(n, role, s);
      }
      if (r.cut) {
        ask = basePrompt + this.cutNote({ n, role, cwd }, head);
        continue;
      }
      const why = failureText(r, s);
      const limitWhy =
        s.rateLimit?.status === 'rejected' && !provider.isRateLimited(why)
          ? `${why ? `${why} ` : ''}(429 rate limit)`
          : why;
      const t0 = Date.now();
      if (await this.limitPause(limitWhy, limit, n)) {
        ask = basePrompt + this.cutNote({ n, role, cwd }, head);
        limitWaitMs += Date.now() - t0;
        continue;
      }
      this.emit(`#${n} ${role} attempt ${attempt} failed: ${why}`);
      if (r.timedOut) {
        this.yieldToOptimizer({ n, role, cwd });
      }
      const progress = r.timedOut && git(cwd, 'rev-parse', 'HEAD') !== head;
      ask = basePrompt + this.retryNote(cwd, r, progress);
      if (progress && extra > 0) {
        extra--;
      } else {
        attempt++;
      }
    }
    throw critical(`${role} agent failed twice`);
  }

  async takeSeat(n, role, seat, hold) {
    let waitedMs = await hold();
    let told = false;
    const onWait = (most) => {
      if (!told) {
        told = true;
        this.emit(`#${n} ${role} waits: ${most} agents work, the most for all features`);
      }
    };
    const keepMs = (this.sw.agentTimeoutMin + SEAT_SPARE_MIN) * 60e3;
    let seated = seat === null;
    for await (const _ of loopWhile(() => !seated)) {
      seat.leave = await agentSeat(this.root, { run: this.key, keepMs, onWait });
      this.checkPause();
      seated = !this.paused;
      if (!seated) {
        seat.leave();
        waitedMs += await hold();
      }
    }
    return waitedMs;
  }

  async holdStart(n, role, providerId, limit) {
    let total = 0;
    let waited = 0;
    for await (const _ of loopWhile((at) => at === 0 || waited)) {
      total += await this.pauseGate(() => this.holdRole(n, role));
      this.switchAfterWait(n, limit);
      waited = await this.waitReset(n, providerId, () => this.holdRole(n, role));
      total += waited;
    }
    return total;
  }

  async runCli(file, args, { provider = this.provider, bin = this.binOf(provider), ...options }, resultOutPath) {
    const isFinal = (out) => {
      const s = provider.readStream(out);
      return !s.isError && Boolean(s.structured || readResultFile(resultOutPath));
    };
    const afterResult = { graceMs: this.sw.resultGraceSec * 1000, isFinal };
    writeFileSync(`${file}.open`, '');
    try {
      return await sh(bin, args, { ...options, cuttable: true, afterResult });
    } finally {
      rmSync(`${file}.open`, { force: true });
    }
  }

  landedCommits() {
    const file = path.join(this.dir, 'landed');
    return new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  }

  guardSnapshot(n, role) {
    try {
      const snap = snapshotRepo(this.root);
      const { main } = snap;
      for (const base of [this.base, ...liveBases(this.dir, new Date(), pidAlive)]) {
        if (base !== main) {
          delete snap.branches[base];
        }
      }
      return snap;
    } catch (error) {
      this.emit(`#${n} ${role}: checkout not checked: ${error.message}`);
      return null;
    }
  }

  reportChanges(n, role, before) {
    const after = before && this.guardSnapshot(n, role);
    const kept = after && withoutOthersMoves(this.root, before, after, this.landedCommits());
    const changes = kept ? changedSince(before, kept) : [];
    if (changes.length === 0) {
      return;
    }
    this.emit(`#${n} ${role}: changed outside the ticket while it ran: ${changes.join('; ')}`);
    try {
      const list = changes.map((c) => `- \`${c}\``).join('\n');
      comment(
        this.cfg,
        n,
        `Changed outside the ticket while \`${role}\` ran (by the agent, or by someone else at the same time):\n\n${list}`,
      );
    } catch (error) {
      this.emit(`#${n} comment write failed: ${error.message}`);
    }
  }

  reportEnded(n, role, { ended, leftovers }) {
    if (ended) {
      this.emit(
        `#${n} ${role}: returned its result but did not exit in ${this.sw.resultGraceSec} s: process tree ended`,
      );
    }
    if (leftovers) {
      this.emit(`#${n} ${role}: ended ${leftovers} leftover process(es)`);
    }
  }

  holdRole(n, role) {
    if (role === 'swarm-coder' || role === 'swarm-tester') {
      const T = this.t(n);
      T.heldRound = T.rounds;
      this.save();
    }
  }

  cutNote({ n, role, cwd }, head) {
    this.holdRole(n, role);
    this.saveCut(n, cwd);
    const committed = git(cwd, 'rev-parse', 'HEAD') !== head;
    if (!committed && !git(cwd, 'status', '--porcelain')) {
      return '';
    }
    return `\nA pause cut your previous attempt. Its work is still in this worktree: commits (git log) and uncommitted edits (git status). Keep it: check the edits, commit them first, then go on.`;
  }

  saveCut(n, cwd) {
    throw new Error(`no worktree layer in ${this.key} to save the work of #${n} in ${cwd}`);
  }

  logUsage(out, { ticket, role, tier, as, limitWaitMs }) {
    const ctx = {
      t: new Date().toISOString(),
      key: this.key,
      ticket,
      role: role.replace(/^swarm-/u, ''),
      ...this.agentTier(role, tier, { n: ticket, as }),
      limitWaitMs,
    };
    const provider = this.providerFor(ticket);
    const s = provider.readStream(out);
    appendUsage(this.dir, {
      ...usageRecord(s, ctx, (stream, model) => provider.costOf(stream, model, this.cfg)),
      provider: provider.id,
    });
    this.emit(`#${ticket} ${ctx.role} compactions: ${s.compactions}`);
  }

  takeResult({ n, role, tier, as, began, resultOutPath }, r) {
    const ms = Date.now() - began;
    const provider = this.providerFor(n);
    const s = provider.readStream(r.out);
    const fileStructured = readResultFile(resultOutPath);
    if (fileStructured) {
      s.structured = fileStructured;
    }
    this.noteUsage(provider.parseStream(r.out).limit);
    const ran = this.agentTier(role, tier, { n, as });
    const { usd, estimate } = provider.costOf(s, ran.model, this.cfg);
    if (usd) {
      this.addCost(n, usd);
    }
    const refusals = this.reportRefusals(n, role, s.refusals);
    this.history.recordAgent(this.state.tickets[n], {
      role: role.replace(/^swarm-/u, ''),
      ...ran,
      provider: provider.id,
      ms,
      costUsd: usd,
    });
    this.addAttempt(n, {
      role: role.replace(/^swarm-/u, ''),
      compactions: s.compactions,
      timedOut: r.timedOut,
      cost: usd,
      costEstimate: estimate,
      ...(refusals.length > 0 ? { refusals } : {}),
    });
    return s;
  }

  reportRefusals(n, role, refusals = []) {
    for (const what of refusals) {
      this.emit(`#${n} ${role}: refused: ${what.slice(0, 200)}`);
    }
    return refusals;
  }

  addCost(n, usd) {
    const T = this.t(n);
    T.cost = (T.cost || 0) + usd;
    this.save();
  }

  addAttempt(n, attempt) {
    const T = this.t(n);
    T.attempts = [...(T.attempts ?? []), attempt];
    this.save();
  }

  accept(n, role, s) {
    const so = s.structured;
    this.reportDenials(n, role, s.denials);
    if (so.permission && s.denials.length === 0) {
      this.emit(`#${n} ${role}: permission note with no refused call, ignored: ${so.permission.slice(0, 200)}`);
    } else if (so.permission) {
      throw new StopError(`${role} needs permission: ${so.permission}`, 'permission');
    }
    return so;
  }

  retryNote(cwd, r, committed) {
    if (!r.timedOut || !(committed || git(cwd, 'status', '--porcelain'))) {
      return '';
    }
    return `\nYour previous attempt timed out after ${this.sw.agentTimeoutMin} min. Its work is still in this worktree: commits (git log) and uncommitted edits (git status). Keep it: check the edits, commit them first, then go on. Commit after each small step, so a timeout loses little.`;
  }

  syncPrivate(n, from, to) {
    try {
      for (const { file, kept } of shareDocs(this.root, from, to)) {
        this.emit(`#${n} ${file} was changed in two places: the stored copy stays, the other one is at ${kept}`);
      }
    } catch (error) {
      this.emit(`#${n} private files not synced: ${error.message}`);
    }
  }

  reportDenials(n, role, denials) {
    if (denials.length === 0) {
      return;
    }
    const what = denials
      .map((d) => `${d.tool_name}(${String(d.tool_input?.command ?? d.tool_input?.file_path ?? '').slice(0, 100)})`)
      .join(', ');
    this.emit(`#${n} ${role}: ${denials.length} permission denial(s): ${what}`);
  }

  checksLine() {
    const gates = this.gatesList();
    if (!gates) {
      return '';
    }
    const all = this.sw.ticketChecks ?? this.sw.checks;
    const quick = this.dir ? quickGates(this.dir, all, [...(this.sw.rerun ?? []), ...this.sw.locked]) : [];
    const after = `Repo gates the runner runs on the integration branch after the round merge: ${gates}.`;
    if (quick.length === 0) {
      return `${after} Do not run them yourself; run only the checks for what you touched.\n`;
    }
    const names = quick.map((c) => `"${c}"`).join(', ');
    return `${after} These take under a minute: ${names}. Run each one bare in your worktree before your last commit and fix what it finds in your files: a gate that fails costs a whole round (leave one that is refused). Do not run the other gates yourself; run only the checks for what you touched.\n`;
  }

  testCommand(dir) {
    const own = (dir ? retestAt(dir, this.sw.retest) : this.sw.retest) ?? 'node --test';
    return machinesServe(this.root) ? `node "${SELF}" lock --name tests -- ${own}` : own;
  }

  ruleLines(role, dir) {
    const lockLine =
      this.sw.locked.length > 0
        ? `Shared-resource lock: run any command starting with ${this.sw.locked.map((c) => `"${c}"`).join(', ')} as: node "${SELF}" lock -- <command>\n`
        : '';
    const depsLine = this.sw.shareDeps
      ? `Dependencies: ${this.sw.shareDeps.dirs.join(', ')} link to an install other worktrees share. Never run "${this.sw.install}" or a package add/remove command there. To change dependencies, first run: node "${SELF}" deps (it makes a private install in your worktree).\n`
      : '';
    const checksLine = role === 'reviewer' ? '' : this.checksLine();
    const testLine = TEST_ROLES.has(role)
      ? `Tests: run one test file at a time with the repo's single-file command: ${this.testCommand(dir)} "<file>". Never run a whole suite (no bare "npm test" or "npm run test:unit"); the runner runs the suites.\n`
      : '';
    const privateLine = readMark(this.root) ? `${PRIVATE_DOCS_LINE}${textRule(this.root)}` : '';
    return `${privateLine}${lockLine}${depsLine}${checksLine}${testLine}${this.laterGatesLine()}`;
  }

  facts({ n, issue, role, tier, extra = '' }) {
    const at = role === 'reviewer' || role === 'merge' ? this.intRole(n) : role;
    return `Ticket #${n} in ${this.cfg.repo}: "${issue.title}". Its full text is below; do not fetch it again.
<ticket>
${(issue.body ?? '').trim()}
</ticket>
Your worktree (cwd): ${this.wt(n, at)}
Commands already run in this worktree. Run each one bare, with no "cd ... &&" prefix and no "&&" chain: allow rules match only a bare command, and a chained one is refused.
Commit hooks always run. When a hook fails, fix the cause (a hook that says to update a baseline means run that update) and commit again.
Your branch: ${branchName(n, at)}
Base branch: ${this.baseOf(n)}
Round ${this.t(n).rounds}, tier ${tierName(tier)}.
Co-author line for commits: ${this.coAuthor(tier.model, n)}
${this.ruleLines(role, this.wt(n, at))}${extra}`;
  }
}
