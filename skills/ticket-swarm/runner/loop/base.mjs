// Swarm runner state: config, the state file, the event log and the names of a ticket's worktrees.
import { existsSync, readFileSync, appendFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from '../../../update-gh-board/board.mjs';
import { BACKUP_WAIT_MIN, backupOf, choiceFile, chooseProvider } from '../ladder/backup.mjs';
import * as history from './history.mjs';
import {
  aliveHeld,
  changedMs,
  processAlive,
  readAlive,
  readJson,
  runnerLive,
  unfinished,
  writeAtomic,
} from '../files.mjs';
import { ownHostPid } from '../run-files/hidden.mjs';
import { DEFAULT_LADDER, STOPPED, applyRetry } from '../ladder/ladder.mjs';
import { changedFiles, livePeers, peerLines, pidAlive } from '../pause/peers.mjs';
import { newState, ticketPipeline } from '../pipeline/pipeline-copy.mjs';
import { excludeProofs } from '../demo/proof.mjs';
import { getProvider } from '../../providers/index.mjs';
import { providerOverride } from '../../providers/overrides.mjs';
import { heartbeat } from '../../agent-streams/stream/stream.mjs';
import { loopWhile } from './loop-while.mjs';

/**
 * @typedef {{ keys: string[], dirs: string[] }} ShareDeps
 * @typedef {{ slots: number, permissionMode: string, autoMode?: boolean, agentTimeoutMin: number, resultGraceSec: number, checkTimeoutMin: number, testFile: string, locked: string[],
 *   coAuthor: Record<string, string>, install?: string, shareDeps?: ShareDeps, log?: string, provider?: string, claudeBin?: string,
 *   modelMap?: Record<string, string>,
 *   checks?: string[], ticketChecks?: string[], e2e?: string, rerun?: string[], affected?: Record<string, string>, allow?: string[], gateFailsPerTier: number, reviewMaxLines: number,
 *   roleModels?: Record<string, string>, autoPause?: false | { atPercent?: number, mode?: 'soft' | 'hard' },
 *   backup?: boolean | string, backupWaitMin?: number }} SwarmConfig
 */

/** A `<key>.claim` folder older than this was left by a runner that died while it held it. */
const CLAIM_STALE_MS = 10e3;

const stamp = () => new Date().toTimeString().slice(0, 5);

const DEFAULTS = {
  slots: 2,
  permissionMode: 'auto',
  agentTimeoutMin: 60,
  resultGraceSec: 30,
  checkTimeoutMin: 20,
  testFile: String.raw`(^|/)(test_[^/]+|[^/]+_test)\.\w+$|\.(test|spec)\.\w+$`,
  gateFailsPerTier: 2,
  reviewMaxLines: 4000,
  backupWaitMin: BACKUP_WAIT_MIN,
};

/** The branch of a ticket role. The merge role holds the ticket branch itself. */
export const branchName = (n, role) => (role === 'merge' ? `ticket/${n}` : `ticket/${n}-${role}`);

export class SwarmBase {
  /** True for a process that must not write the state file (`debug`). */
  readOnly = false;
  /** True after a `drain` request: no new ticket starts. */
  draining = false;
  /** The round recorder: here, so the runner layers above need no import of their own. */
  history = history;

  constructor(cfg, key, base, { provider, backup } = {}) {
    this.cfg = cfg;
    /** @type {string} */
    this.root = cfg.root;
    /** @type {SwarmConfig} */
    this.sw = { ...DEFAULTS, locked: [], nocache: [], coAuthor: {}, ...cfg.swarm };
    // Auto mode never skips the permission checks.
    if (this.sw.autoMode && this.sw.permissionMode === 'bypassPermissions') {
      this.sw.permissionMode = 'auto';
    }
    this.dir = path.join(this.root, '.claude', 'swarm');
    mkdirSync(this.dir, { recursive: true });
    excludeProofs(this.root);
    this.key = key;
    this.statePath = path.join(this.dir, `${key}.json`);
    this.logPath = path.join(this.dir, `${key}.log`);
    this.state = existsSync(this.statePath)
      ? JSON.parse(readFileSync(this.statePath, 'utf8'))
      : newState(this.root, this.sw, { key, base });
    if (base && this.state.base && base !== this.state.base) {
      throw new Error(`State ${this.statePath} uses base ${this.state.base}, not ${base}. Delete it to change base.`);
    }
    this.state.base ||= base;
    this.base = this.state.base;
    this.provider = this.runProvider(provider);
    this.state.provider = this.provider.id;
    this.bin = this.provider.findBin(cfg);
    this.claude = this.bin;
    this.agentSettings = this.provider.permissionSettings?.(this.sw.allow) ?? '';
    /** Binaries and permission settings of the Providers of ticket attempts, by Provider id. */
    this.bins = new Map([[this.provider.id, this.bin]]);
    this.settings = new Map([[this.provider.id, this.agentSettings]]);
    // `--backup` / `--no-backup` of this run is kept for a resume; else `swarm.backup`, off by default.
    if (backup !== undefined) {
      this.state.backup = backup;
    }
    /** The backup Provider id, or null when the backup is off. */
    this.backup = backupOf(this.state.backup ?? this.sw.backup ?? false, this.provider.id);
    /** The reset time of each Provider that ran out of usage, by Provider id. */
    this.limits = new Map();
    // A change no runner has taken yet applies from the start; `takeChoice` saves it and removes the request.
    this.applyChoice(readJson(choiceFile(this.dir, this.key)) ?? {});
    this.testRe = new RegExp(this.sw.testFile, 'u');
  }
  /**
   * The Provider of this run: the saved one (of a catch-up: that of the parent's run), else the repo default.
   * `asked` replaces the saved one only when every ticket is done or closed.
   */
  runProvider(asked) {
    if (asked !== undefined) {
      getProvider(this.cfg, asked); // an unknown name is refused as such, not as a conflict
    }
    const parent = /^(?<run>p\d+)-catchup$/u.exec(this.key)?.groups.run;
    const saved = parent ? readJson(path.join(this.dir, `${parent}.json`))?.provider : this.state.provider;
    if (asked && saved && asked !== saved && unfinished(this.state)) {
      // A restart can still name the priority of before a `provider` change, or the one a pending change names.
      const pending = readJson(choiceFile(this.dir, this.key))?.priority;
      if (asked === pending || this.state.formerProviders?.includes(asked)) {
        return getProvider(this.cfg, saved);
      }
      throw new Error(
        `Run ${this.key} uses provider "${saved}", not "${asked}". It can change when every ticket is done or closed.`,
      );
    }
    return getProvider(this.cfg, asked || saved);
  }
  /**
   * The adapter of ticket `n`'s current attempt: the Provider its state records, else the priority one (with
   * the backup on: the backup while the priority is out of usage), which it then records. With no ticket `n` in the state (a catch-up of a parent): the priority Provider.
   */
  providerFor(n) {
    const T = n === undefined ? undefined : this.state.tickets[n];
    if (!T) {
      return this.provider;
    }
    if (!T.provider) {
      T.provider = this.attemptProvider();
      if (T.provider !== this.provider.id) {
        const from = this.provider.id;
        T.fallback = {
          from,
          to: T.provider,
          why: `${from} out of usage`,
          at: new Date().toISOString(),
        };
        this.emit(`#${n} starts on ${T.provider}: ${T.fallback.why}`);
      }
    }
    return T.provider === this.provider.id ? this.provider : getProvider(this.cfg, T.provider);
  }
  /** The Provider id a new ticket attempt takes: the priority one, else the backup while the priority is out. */
  attemptProvider() {
    return this.chooseNow() ?? this.provider.id;
  }
  /** `chooseProvider` on the limits known now: null when the swarm has to wait for a reset. */
  chooseNow() {
    const { limits, backup } = this;
    const waitMin = this.sw.backupWaitMin;
    return chooseProvider({ priority: this.provider.id, backup, limits, now: Date.now(), waitMin });
  }
  /** The CLI binary of `provider`, found once. */
  binOf(provider) {
    if (!this.bins.has(provider.id)) {
      this.bins.set(provider.id, provider.findBin(this.cfg));
    }
    return this.bins.get(provider.id);
  }
  /** The agent permission settings of `provider` for `swarm.allow`, made once per read of it. */
  settingsOf(provider) {
    if (!this.settings.has(provider.id)) {
      this.settings.set(provider.id, provider.permissionSettings?.(this.sw.allow) ?? '');
    }
    return this.settings.get(provider.id);
  }
  save() {
    if (!this.readOnly) {
      writeAtomic(this.statePath, JSON.stringify(this.state, null, 2));
    }
  }
  /** Save what ticket `n` does now (`null`: no step runs) and when that step started. */
  setStep(n, step) {
    const T = this.t(n);
    T.step = step;
    T.stepAt = step ? new Date().toISOString() : null;
    history.noteStep(T, step);
    this.save();
  }
  /**
   * Run `work` while `<key>.alive` says that this runner holds the run, with a new beat every 10 s.
   * Only a normal end removes the file: a crash leaves it stale.
   */
  async holdRun(work) {
    const file = path.join(this.dir, `${this.key}.alive`);
    const cmd = process.argv.slice(2).join(' ');
    const beat = () => {
      // `webui`: the Web UI or its orchestrator started this runner, so no terminal orchestrates its parent.
      // Only a turn of the Web UI's orchestrator has `SWARM_ASK_KEY`.
      const origin = process.env.SWARM_WEBUI || process.env.SWARM_ASK_KEY ? { webui: true } : {};
      const content = { ...heartbeat(process.pid, new Date(), cmd), ...origin };
      writeAtomic(file, JSON.stringify(content));
    };
    await this.claimRun(file, beat);
    // A drain request is for the run that was live then: a new run does not take an old one.
    rmSync(path.join(this.dir, `${this.key}.drain.json`), { force: true });
    this.tick(); // a run that starts during a pause starts paused
    const timer = setInterval(() => {
      try {
        beat();
        this.tick();
      } catch (error) {
        // A reader can lock the file: the next beat writes it. A missed beat must not end the run.
        console.error(`heartbeat not written: ${error.message}`);
      }
    }, 10e3);
    try {
      await work();
      this.leavePeers();
      rmSync(file, { force: true });
    } finally {
      clearInterval(timer);
    }
  }
  /**
   * Take the run with its first beat, or throw when another live runner holds it. The folder `<key>.claim`
   * makes the check and the beat one step, so of two runners that start at the same moment one refuses.
   */
  async claimRun(file, beat) {
    const claim = path.join(this.dir, `${this.key}.claim`);
    for await (const _ of loopWhile()) {
      try {
        mkdirSync(claim);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') {
          throw error;
        }
        // A claim is held for a moment: an old one was left by a runner that died while it held it.
        if (Date.now() - changedMs(claim) > CLAIM_STALE_MS) {
          rmSync(claim, { recursive: true, force: true });
        } else {
          await sleep(100);
        }
      }
    }
    try {
      const alive = readAlive(file);
      if (alive?.unreadable && aliveHeld(file)) {
        throw new Error(
          `${this.key} already has a live runner: its heartbeat file is being written. Stop it or wait for it to end.`,
        );
      }
      // `restart` writes the first beat with the pid of the hidden host of this runner (Windows).
      if (alive && !alive.unreadable && alive.pid !== process.pid && alive.pid !== ownHostPid() && runnerLive(alive)) {
        throw new Error(
          `${this.key} already has a live runner: pid ${alive.pid} (${alive.cmd || 'no command'}), last beat ${alive.t}. Stop it or wait for it to end.`,
        );
      }
      beat();
    } finally {
      rmSync(claim, { recursive: true, force: true });
    }
  }
  /** What a runner does with each heartbeat besides the beat; the pause layer fills it. */
  tick() {
    this.ticks = (this.ticks ?? 0) + 1;
    this.takeTestJobs();
  }
  /** Take the `test-jobs` requests: `T.testJobs` is the test files at once of the gates of one ticket. */
  takeTestJobs() {
    const pre = `${this.key}.jobs-`;
    let files = [];
    try {
      files = readdirSync(this.dir).filter((x) => x.startsWith(pre) && x.endsWith('.json'));
    } catch {
      return;
    }
    for (const f of files) {
      const n = Number(f.slice(pre.length, -5));
      const asked = readJson(path.join(this.dir, f));
      const T = this.state?.tickets?.[n];
      if (!asked || !T) {
        continue;
      }
      rmSync(path.join(this.dir, f), { force: true });
      if (asked.jobs === null || asked.jobs === undefined) {
        delete T.testJobs;
      } else {
        T.testJobs = asked.jobs;
      }
      this.save();
      this.emit(`#${n} test files at once: ${T.testJobs ?? 'default'}`);
    }
  }
  /** Tell this run and the other live runs about each other. Only the first call of a run does it. */
  joinPeers(running) {
    if (this.joined) {
      return;
    }
    this.joined = true;
    this.save(); // the other runs read the base of this run from its state file
    this.tellPeers(() => {
      const files = changedFiles(this.root, this.base, running);
      const self = { key: this.key, base: this.base, pid: process.pid, running, files };
      const { own, others } = peerLines(self, livePeers(this.dir, new Date(), pidAlive));
      for (const line of own) {
        this.emit(line);
      }
      return others;
    });
  }
  /** Tell the other live runs that this run is done. */
  leavePeers() {
    this.tellPeers(() => {
      const peers = livePeers(this.dir, new Date(), pidAlive).filter((p) => p.key !== this.key);
      return Object.fromEntries(peers.map((p) => [p.key, [`PEER done: ${this.key}`]]));
    });
  }
  /** Append the lines `make` returns to the log of each named run. A failed notice must not end the run. */
  tellPeers(make) {
    try {
      for (const [key, lines] of Object.entries(make())) {
        const text = lines.map((l) => `${stamp()} ${l}\n`).join('');
        appendFileSync(path.join(this.dir, `${key}.log`), text);
      }
    } catch (error) {
      console.error(`peers not told: ${error.message}`);
    }
  }
  /** Apply the `retry` requests a CLI call left while this runner holds the state (it would overwrite a direct edit). */
  takeSlots() {
    const f = path.join(this.dir, `${this.key}.slots.json`);
    if (!existsSync(f)) {
      return;
    }
    const { slots } = JSON.parse(readFileSync(f, 'utf8'));
    rmSync(f);
    if (slots > 0 && slots !== this.sw.slots) {
      this.sw.slots = slots;
      this.emit(`slots now ${slots}`);
      this.gate?.wake();
    }
  }
  /**
   * Take a `provider` request: the priority Provider and the backup of this run change. An attempt that runs keeps
   * its own Provider; the next one follows the new choice.
   */
  takeChoice() {
    const file = choiceFile(this.dir, this.key);
    // `readJson` gives nothing for a file that is still being written.
    const asked = this.readOnly ? null : readJson(file);
    if (!asked) {
      return;
    }
    rmSync(file, { force: true });
    this.applyChoice(asked);
    this.startReading = null; // the usage of the priority Provider is read again
    this.save();
    const backup = this.backup ?? 'off';
    this.emit(`PROVIDER priority ${this.provider.id}, backup ${backup}: applies from the next ticket attempt`);
  }
  /** Set the priority Provider, the backup and the optimizer switch that request `asked` names. */
  applyChoice(asked) {
    if (asked.optimizer !== undefined) {
      this.state.optimizer = asked.optimizer;
    }
    if (asked.backup !== undefined) {
      this.state.backup = asked.backup;
    }
    if (asked.priority && asked.priority !== this.provider.id) {
      this.takePriority(asked.priority);
    }
    this.backup = backupOf(this.state.backup ?? this.sw.backup ?? false, this.provider.id);
  }
  /** Make Provider `id` the priority one; with no CLI of it the run keeps the one it has. */
  takePriority(id) {
    let next;
    try {
      next = getProvider(this.cfg, id);
      this.binOf(next);
    } catch (error) {
      this.emit(`provider ${id} not taken: ${error.message}`);
      return;
    }
    const old = this.provider.id;
    this.state.formerProviders = [...new Set([...(this.state.formerProviders ?? []), old])].filter((p) => p !== id);
    this.provider = next;
    this.state.provider = id;
    this.bin = this.binOf(next);
    this.claude = this.bin;
    this.agentSettings = this.settingsOf(next);
    this.usage = undefined;
    this.usageAt = 0;
  }
  /** Take a `drain` request: from then on this run starts no new ticket. */
  takeDrain() {
    const f = path.join(this.dir, `${this.key}.drain.json`);
    if (!existsSync(f)) {
      return;
    }
    rmSync(f);
    if (!this.draining) {
      this.draining = true;
      this.emit('drain: no new ticket starts; the running ones finish');
    }
  }
  /** True when a runner holds this run now. */
  runnerLive() {
    return runnerLive(readJson(path.join(this.dir, `${this.key}.alive`)));
  }
  /** True when a `debug` agent works in the worktrees of ticket `n`. */
  debugging(n) {
    const lock = readJson(path.join(this.dir, `${this.key}.debug-${n}.json`));
    return Boolean(lock && processAlive(lock.pid));
  }
  /** Add the costs that `debug` runs left in files to their tickets. */
  takeCosts() {
    const pre = `${this.key}.cost-`;
    for (const f of readdirSync(this.dir).filter((x) => x.startsWith(pre) && x.endsWith('.json'))) {
      const file = path.join(this.dir, f);
      const cost = readJson(file);
      const T = this.state.tickets[cost?.n];
      if (T) {
        T.cost = (T.cost || 0) + cost.usd;
        this.save();
      }
      rmSync(file);
    }
  }
  takeRetries(running = new Map()) {
    const pre = `${this.key}.retry-`;
    for (const f of readdirSync(this.dir).filter((x) => x.startsWith(pre) && x.endsWith('.json'))) {
      const n = Number(f.slice(pre.length, -5));
      const T = this.state.tickets[n];
      if (running.has(n)) {
        continue;
      }
      if (T && STOPPED.has(T.phase)) {
        const req = readFileSync(path.join(this.dir, f), 'utf8');
        applyRetry(T, JSON.parse(req));
        this.reloadAllow(); // a retry can follow a new rule in swarm.allow
        this.save();
        const how = T.askSplit
          ? 'the optimizer runs'
          : `resumes at round ${T.rounds + 1}${T.restart ? ` from ${T.restart.model}` : ''}`;
        this.emit(`#${n} retry taken: ${how}`);
      }
      rmSync(path.join(this.dir, f));
    }
  }
  reloadAllow() {
    try {
      this.sw.allow = loadConfig(this.root).swarm?.allow;
      this.agentSettings = this.provider.permissionSettings?.(this.sw.allow) ?? '';
      this.settings = new Map([[this.provider.id, this.agentSettings]]);
    } catch (error) {
      console.error(`swarm.allow was not read again: ${error.message}`);
    }
  }
  emit(line) {
    const l = `${stamp()} ${line}`;
    console.log(l);
    appendFileSync(this.logPath, `${l}\n`);
  }
  t(n) {
    return (this.state.tickets[n] ||= {
      phase: 'new',
      failures: 0,
      rounds: 0,
      rows: [],
      findings: [],
    });
  }
  wt(n, role) {
    return path.join(this.root, '.claude', 'worktrees', `t${n}-${role}`);
  }
  /** The resolved pipeline of ticket `n` (see `ticketPipeline`). */
  pipelineOf(n) {
    return ticketPipeline(this.state, this.sw, n);
  }
  ladderOf(n) {
    return this.pipelineOf(n).ladder ?? DEFAULT_LADDER;
  }
  /** Keep the resolved pipeline of ticket `n` in its state. */
  setPipeline(n, pipeline) {
    this.t(n).pipeline = pipeline;
  }
  /** The agents of the `work` stage of ticket `n`: `{ role, agent, owns }`. */
  workersOf(n, pipeline = this.pipelineOf(n)) {
    return pipeline.stages.find((s) => s.kind === 'work')?.agents ?? [];
  }
  /** Worktree roles of a ticket: its workers, and `merge` for two or more (one worker's branch integrates). */
  roles(n, pipeline = this.pipelineOf(n)) {
    const workers = this.workersOf(n, pipeline).map((a) => a.role);
    return workers.length > 1 ? [...workers, 'merge'] : workers;
  }
  /** The role whose worktree and branch hold the integration branch. */
  intRole(n, pipeline = this.pipelineOf(n)) {
    const workers = this.workersOf(n, pipeline);
    return workers.length === 1 ? workers[0].role : 'merge';
  }
  /**
   * The worker that owns file `f` of ticket `n`: a worker whose `owns` is a pattern that matches it, else the
   * `tests` owner for a test file, else the `source` owner. Undefined when none owns it.
   */
  ownerOf(n, f, pipeline = this.pipelineOf(n)) {
    const file = f.replaceAll('\\', '/');
    const workers = this.workersOf(n, pipeline);
    const kind = this.testRe.test(file) ? 'tests' : 'source';
    const pattern = workers.find((a) => !['tests', 'source'].includes(a.owns) && new RegExp(a.owns, 'u').test(file));
    return (pattern ?? workers.find((a) => a.owns === kind))?.role;
  }
  /** The branch ticket `n` starts from and lands on: of a sub-ticket, the integration branch of its source. */
  baseOf(n) {
    return this.t(n).base ?? this.base;
  }
  /** The co-author line of `model` on the Provider of ticket `n` (none: the priority Provider). */
  coAuthor(model, n) {
    const provider = this.providerFor(n);
    if (provider.coAuthor) {
      return provider.coAuthor(model, this.cfg);
    }
    const override = providerOverride(this.cfg, provider.id, 'coAuthor', model);
    const name = override ?? `Claude ${model[0].toUpperCase()}${model.slice(1)}`;
    return `Co-Authored-By: ${name} <noreply@anthropic.com>`;
  }
  /** The gates of a ticket round (`swarm.ticketChecks`, else `swarm.checks`) as a quoted list, or ''. */
  gatesList() {
    return (this.sw.ticketChecks ?? this.sw.checks ?? []).map((c) => `"${c}"`).join(', ');
  }
  /**
   * The line that keeps an agent off the full gates (`swarm.checks` not in `swarm.ticketChecks`), or '' when a ticket
   * round runs the full gates. A ticket's Checks may still name them; they run once on the parent branch.
   */
  laterGatesLine() {
    const ticket = this.sw.ticketChecks;
    const later = ticket ? (this.sw.checks ?? []).filter((c) => !ticket.includes(c)) : [];
    if (!later.length) {
      return '';
    }
    const list = later.map((c) => `"${c}"`).join(', ');
    return `Do not run ${list}, even when the ticket's Checks name it: the runner runs it once on the parent branch before its PR.\n`;
  }
}
