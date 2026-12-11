// One agent run: the provider CLI call with its retries, and the prompt facts every role gets.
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
import { comment } from '../../../update-gh-board/board.mjs';
import { providerEnv } from '../../providers/index.mjs';
import { AgentGate } from './agent-gate.mjs';
import { retestAt } from '../files.mjs';
import { agentRootsOf } from '../pipeline/base-defs.mjs';
import { SELF } from './agents.mjs';
import { branchName } from './base.mjs';
import { StopError, critical } from './errors.mjs';
import { changedSince, snapshotRepo, withoutOthersMoves } from '../pause/guard.mjs';
import { agentTier as tierOfAgent, tierName } from '../ladder/ladder.mjs';
import { liveBases, pidAlive } from '../pause/peers.mjs';
import { SwarmTriggers } from '../optimizer/optimizer-gate.mjs';
import { sh, git, defaultBranch } from '../run-files/proc.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { loopWhile } from './loop-while.mjs';

/** The roles that may run a test file: each runs one file at a time, never a suite. */
const TEST_ROLES = new Set(['coder', 'tester', 'reviewer']);

/** Move the stream of an earlier run to `old`, so the Web UI can still list it. */
function keepOld(file, old, name) {
  const found = statSync(file, { throwIfNoEntry: false });
  if (!found?.size) {
    return;
  }
  try {
    mkdirSync(old, { recursive: true });
    renameSync(file, path.join(old, `${name}.${Math.round(found.mtimeMs)}.jsonl`));
  } catch {
    // A stream that something holds open is overwritten.
  }
}

/** Read a structured result JSON object written by an MCP result server, or null when absent/invalid. */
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

/** Why a run failed, in one line. */
function failureText(r, s) {
  if (r.timedOut) {
    return 'timed out';
  }
  return (s.resultText || r.err || r.out).trim().split(/\r?\n/u).slice(-3).join(' | ').slice(0, 300);
}

/** Writes an agent's output to its stream file and gives each rate-limit event to `onLimit` as it arrives. */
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
        // A failed pause write must not end the runner from inside a stream handler.
        console.error(`usage reading not taken: ${error.message}`);
      }
    }
  };
}

export class SwarmAgents extends SwarmTriggers {
  /** The model and effort of agent `role` at `tier` for ticket `n`. `as`: its pipeline role, else its own name. */
  agentTier(role, tier, { n, as } = {}) {
    const name = as ?? role.replace(/^swarm-/u, '');
    // Role names are unique over the stages of a pipeline.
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

  /** The empty stream file of a new agent run: `.claude/swarm/<key>/<n>-<role>[-<part>].jsonl`. */
  newStreamFile(n, role, part) {
    const dir = path.join(this.dir, this.key);
    mkdirSync(dir, { recursive: true });
    const name = [n, role.replace(/^swarm-/u, ''), part].filter(Boolean).join('-');
    const file = path.join(dir, `${name}.jsonl`);
    keepOld(file, path.join(dir, 'old'), name);
    writeFileSync(file, '');
    return file;
  }

  /**
   * Run agent `role` for ticket `n` until it returns a result; two failed attempts stop the ticket.
   * `part` keeps the stream files of agents apart that run the same role at the same time.
   */
  async agent(options) {
    // The slots are an agent budget: an agent waits here for one. The optimizer takes none.
    if (options.role === 'swarm-optimizer') {
      return this.runAgent(options);
    }
    this.gate ??= new AgentGate(() => this.sw.slots);
    const release = await this.gate.take();
    try {
      return await this.runAgent(options);
    } finally {
      release();
    }
  }

  async runAgent({ role, n, cwd, tier, prompt, schema, part, as }) {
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
    const env = providerEnv(provider, prepared?.env);
    const toInput = prepared?.input ?? ((text) => text); // a Provider may frame the prompt on stdin
    const resultOutPath = prepared?.resultOutPath ?? null;
    const limit = { who: `#${n} ${role}`, why: '', waits: 0, waited: '' };
    let ask = basePrompt;
    let extra = 3; // timeouts that made a commit and so cost no attempt
    let attempt = 1;
    let limitWaitMs = 0; // waited on a usage limit since the last run
    for await (const _ of loopWhile(() => attempt <= 2)) {
      await this.readStaleUsage(n);
      // Last before the start: no pause can come between the gate and the spawn.
      limitWaitMs += await this.holdStart(n, role, provider.id, limit);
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
      const r = await this.runCli(file, args, options, resultOutPath);
      this.reportChanges(n, role, before);
      this.reportEnded(n, role, r);
      this.logUsage(r.out, { ticket: n, role, tier, as, limitWaitMs });
      limitWaitMs = 0;
      const s = this.takeResult({ n, role, tier, as, began, resultOutPath }, r);
      if (r.code === 0 && s.structured && !s.isError) {
        return this.accept(n, role, s);
      }
      // A run that a hard pause killed is no failure and no attempt.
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
        // The failed run may have left edits: they are kept and saved like those of a cut run.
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

  /** Holds an agent start until no pause and no usage wait is left; gives the ms waited. */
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

  /**
   * One provider CLI process, ended when it stays silent after its result. `<stream>.open` exists until it has
   * exited: the Web UI shows the agent while the runner waits for it.
   */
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

  /** The commits the runner has made in a checkout by landing tickets. */
  landedCommits() {
    const file = path.join(this.dir, 'landed');
    return new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  }

  /** The state an agent must leave alone, or null when it cannot be read (logged: the ticket goes on). */
  guardSnapshot(n, role) {
    try {
      const snap = snapshotRepo(this.root);
      // Runners land tickets on their bases: this run's and any live peer's (a `ticket --base loose/<n>` run makes
      // its own). The default branch is never such a base.
      const main = defaultBranch(this.root);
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

  /** Report in the log and on the ticket what changed outside the ticket while an agent ran. Never stops it. */
  reportChanges(n, role, before) {
    const after = before && this.guardSnapshot(n, role);
    // Moves that plainly came from others (a landing, a pull, a merge on GitHub) are not reported.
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

  /** Log the processes the runner had to end after an agent run. */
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

  /** Note that a pause holds a worker of this round, so a restart goes on with the round and counts no new one. */
  holdRole(n, role) {
    if (role === 'swarm-coder' || role === 'swarm-tester') {
      const T = this.t(n);
      T.heldRound = T.rounds;
      this.save();
    }
  }

  /** After a cut run: save its uncommitted work, and tell the next run to keep it. */
  cutNote({ n, role, cwd }, head) {
    this.holdRole(n, role);
    this.saveCut(n, cwd);
    const committed = git(cwd, 'rev-parse', 'HEAD') !== head;
    if (!committed && !git(cwd, 'status', '--porcelain')) {
      return '';
    }
    return `\nA pause cut your previous attempt. Its work is still in this worktree: commits (git log) and uncommitted edits (git status). Keep it: check the edits, commit them first, then go on.`;
  }

  /** Keep a copy of the uncommitted work of worktree `cwd`; the worktree layer does it. */
  saveCut(n, cwd) {
    throw new Error(`no worktree layer in ${this.key} to save the work of #${n} in ${cwd}`);
  }

  /** Append the record of one agent run to `usage.jsonl`, and log its compaction count. */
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
    const record = {
      ...usageRecord(s, ctx, (stream, model) => provider.costOf(stream, model, this.cfg)),
      provider: provider.id,
    };
    appendFileSync(path.join(this.dir, 'usage.jsonl'), `${JSON.stringify(record)}\n`);
    this.emit(`#${ticket} ${ctx.role} compactions: ${s.compactions}`);
  }

  /** What an agent stream says. Notes its usage reading, adds its cost to the ticket and records the attempt. */
  takeResult({ n, role, tier, as, began, resultOutPath }, r) {
    const ms = Date.now() - began;
    const provider = this.providerFor(n);
    const s = provider.readStream(r.out);
    const fileStructured = readResultFile(resultOutPath);
    if (fileStructured) {
      s.structured = fileStructured;
    }
    this.noteUsage(provider.parseStream(r.out).limit); // the usage pause needs every window, not the short form
    const ran = this.agentTier(role, tier, { n, as });
    const { usd, estimate } = provider.costOf(s, ran.model, this.cfg);
    if (usd) {
      this.addCost(n, usd);
    }
    const refusals = this.reportRefusals(n, role, s.refusals);
    // Before `addAttempt`, which saves the state.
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

  /** Log each action the Provider refused during a run, which may still report success; returns them. */
  reportRefusals(n, role, refusals = []) {
    for (const what of refusals) {
      this.emit(`#${n} ${role}: refused: ${what.slice(0, 200)}`);
    }
    return refusals;
  }

  /** Add the cost of an agent run to ticket `n`. */
  addCost(n, usd) {
    const T = this.t(n);
    T.cost = (T.cost || 0) + usd;
    this.save();
  }

  /** Append one agent run to the attempts of ticket `n`: its compactions, timeout and cost. */
  addAttempt(n, attempt) {
    const T = this.t(n);
    T.attempts = [...(T.attempts ?? []), attempt];
    this.save();
  }

  accept(n, role, s) {
    const so = s.structured;
    this.reportDenials(n, role, s.denials);
    // With no refused call, the text is a note in the wrong field: nothing to allow.
    if (so.permission && s.denials.length === 0) {
      this.emit(`#${n} ${role}: permission note with no refused call, ignored: ${so.permission.slice(0, 200)}`);
    } else if (so.permission) {
      throw new StopError(`${role} needs permission: ${so.permission}`, 'permission');
    }
    return so;
  }

  /** A timeout leaves the edits on disk: tell the next attempt to keep them instead of starting over. */
  retryNote(cwd, r, committed) {
    if (!r.timedOut || !(committed || git(cwd, 'status', '--porcelain'))) {
      return '';
    }
    return `\nYour previous attempt timed out after ${this.sw.agentTimeoutMin} min. Its work is still in this worktree: commits (git log) and uncommitted edits (git status). Keep it: check the edits, commit them first, then go on. Commit after each small step, so a timeout loses little.`;
  }

  /** Log each refused tool call with its command or path, so a missing allow rule is easy to see. */
  reportDenials(n, role, denials) {
    if (denials.length === 0) {
      return;
    }
    const what = denials
      .map((d) => `${d.tool_name}(${String(d.tool_input?.command ?? d.tool_input?.file_path ?? '').slice(0, 100)})`)
      .join(', ');
    this.emit(`#${n} ${role}: ${denials.length} permission denial(s): ${what}`);
  }

  /** The prompt lines on shared resources, shared dependencies and repo gates. */
  ruleLines(role, dir) {
    const lockLine =
      this.sw.locked.length > 0
        ? `Shared-resource lock: run any command starting with ${this.sw.locked.map((c) => `"${c}"`).join(', ')} as: node "${SELF}" lock -- <command>\n`
        : '';
    const depsLine = this.sw.shareDeps
      ? `Dependencies: ${this.sw.shareDeps.dirs.join(', ')} link to an install other worktrees share. Never run "${this.sw.install}" or a package add/remove command there. To change dependencies, first run: node "${SELF}" deps (it makes a private install in your worktree).\n`
      : '';
    const gates = this.gatesList();
    const checksLine = gates
      ? `Repo gates the runner runs on the integration branch after the round merge: ${gates}. Do not run them yourself; run only the checks for what you touched.\n`
      : '';
    const testLine = TEST_ROLES.has(role)
      ? `Tests: run one test file at a time with the repo's single-file command: ${(dir ? retestAt(dir, this.sw.retest) : this.sw.retest) ?? 'node --test'} "<file>". Never run a whole suite (no bare "npm test" or "npm run test:unit"); the runner runs the suites.\n`
      : '';
    return `${lockLine}${depsLine}${role === 'reviewer' ? '' : checksLine}${testLine}${this.laterGatesLine()}`;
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
