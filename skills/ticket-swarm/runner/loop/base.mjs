import { existsSync, readFileSync, appendFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig, whileWaiting } from '../../../update-gh-board/board.mjs';
import { pullDocs } from '../../private/sync.mjs';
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
import { getProvider, providerOverride } from '../../providers/index.mjs';
import { heartbeat } from '../../agent-streams/stream/stream.mjs';
import { loopWhile } from './loop-while.mjs';

const CLAIM_STALE_MS = 10e3;
const BEAT_MS = 10e3;
const LOOK_MS = 1e3;

const guarded = (job) => () => {
  try {
    job();
  } catch (error) {
    console.error(`heartbeat not written: ${error.message}`);
  }
};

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

export const branchName = (n, role) => (role === 'merge' ? `ticket/${n}` : `ticket/${n}-${role}`);

export class SwarmBase {
  readOnly = false;
  draining = false;
  history = history;

  constructor(cfg, key, base, { provider, backup } = {}) {
    this.cfg = cfg;
    this.root = cfg.root;
    this.sw = { ...DEFAULTS, locked: [], nocache: [], coAuthor: {}, ...cfg.swarm };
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
    this.sw.slots = this.state.slots ?? this.sw.slots;
    this.base = this.state.base;
    this.provider = this.runProvider(provider);
    this.state.provider = this.provider.id;
    this.bin = this.provider.findBin(cfg);
    this.claude = this.bin;
    this.agentSettings = this.provider.permissionSettings?.(this.sw.allow) ?? '';
    this.bins = new Map([[this.provider.id, this.bin]]);
    this.settings = new Map([[this.provider.id, this.agentSettings]]);
    if (backup !== undefined) {
      this.state.backup = backup;
    }
    this.backup = backupOf(this.state.backup ?? this.sw.backup ?? false, this.provider.id);
    this.limits = new Map();
    this.applyChoice(readJson(choiceFile(this.dir, this.key)) ?? {});
    this.testRe = new RegExp(this.sw.testFile, 'u');
  }
  runProvider(asked) {
    if (asked !== undefined) {
      getProvider(this.cfg, asked);
    }
    const parent = /^(?<run>p\d+)-catchup$/u.exec(this.key)?.groups.run;
    const saved = parent ? readJson(path.join(this.dir, `${parent}.json`))?.provider : this.state.provider;
    if (asked && saved && asked !== saved && unfinished(this.state)) {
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
  attemptProvider() {
    return this.chooseNow() ?? this.provider.id;
  }
  chooseNow() {
    const { limits, backup } = this;
    const waitMin = this.sw.backupWaitMin;
    return chooseProvider({ priority: this.provider.id, backup, limits, now: Date.now(), waitMin });
  }
  binOf(provider) {
    if (!this.bins.has(provider.id)) {
      this.bins.set(provider.id, provider.findBin(this.cfg));
    }
    return this.bins.get(provider.id);
  }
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
  setStep(n, step) {
    const T = this.t(n);
    T.step = step;
    T.stepAt = step ? new Date().toISOString() : null;
    history.noteStep(T, step);
    this.save();
  }
  async holdRun(work) {
    const file = path.join(this.dir, `${this.key}.alive`);
    const cmd = process.argv.slice(2).join(' ');
    const beat = () => {
      const origin = process.env.SWARM_WEBUI || process.env.SWARM_ASK_KEY ? { webui: true } : {};
      const content = { ...heartbeat(process.pid, new Date(), cmd), ...origin };
      writeAtomic(file, JSON.stringify(content));
    };
    await this.claimRun(file, beat);
    rmSync(path.join(this.dir, `${this.key}.drain.json`), { force: true });
    this.tick();
    const beatAndTick = guarded(() => {
      beat();
      this.tick();
    });
    const timer = setInterval(beatAndTick, BEAT_MS);
    const look = setInterval(
      guarded(() => this.checkPause()),
      LOOK_MS,
    );
    let beatAt = Date.now();
    const wake = whileWaiting(
      guarded(() => {
        this.checkPause();
        if (Date.now() - beatAt >= BEAT_MS) {
          beatAt = Date.now();
          beat();
        }
      }),
    );
    try {
      await this.pullPrivate();
      await work();
      this.leavePeers();
      rmSync(file, { force: true });
    } finally {
      clearInterval(timer);
      clearInterval(look);
      wake();
    }
  }
  checkPause() {}
  async pullPrivate() {
    const state = await pullDocs(this.root);
    if (state && !state.ok) {
      this.emit(`WARNING private files not synced: ${state.error}`);
    }
  }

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
  tick() {
    this.ticks = (this.ticks ?? 0) + 1;
    this.takeTestJobs();
  }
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
  joinPeers(running) {
    if (this.joined) {
      return;
    }
    this.joined = true;
    this.save();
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
  leavePeers() {
    this.tellPeers(() => {
      const peers = livePeers(this.dir, new Date(), pidAlive).filter((p) => p.key !== this.key);
      return Object.fromEntries(peers.map((p) => [p.key, [`PEER done: ${this.key}`]]));
    });
  }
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
  setSlots(slots) {
    this.sw.slots = slots;
    this.state.slots = slots;
    this.save();
  }
  takeSlots() {
    const f = path.join(this.dir, `${this.key}.slots.json`);
    if (!existsSync(f)) {
      return;
    }
    const { slots } = JSON.parse(readFileSync(f, 'utf8'));
    rmSync(f);
    if (slots > 0 && slots !== this.sw.slots) {
      this.setSlots(slots);
      this.emit(`slots now ${slots}`);
      this.gate?.wake();
    }
  }
  takeChoice() {
    const file = choiceFile(this.dir, this.key);
    const asked = this.readOnly ? null : readJson(file);
    if (!asked) {
      return;
    }
    rmSync(file, { force: true });
    this.applyChoice(asked);
    this.startReading = null;
    this.save();
    const backup = this.backup ?? 'off';
    this.emit(`PROVIDER priority ${this.provider.id}, backup ${backup}: applies from the next ticket attempt`);
  }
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
  runnerLive() {
    return runnerLive(readJson(path.join(this.dir, `${this.key}.alive`)));
  }
  debugging(n) {
    const lock = readJson(path.join(this.dir, `${this.key}.debug-${n}.json`));
    return Boolean(lock && processAlive(lock.pid));
  }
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
        this.reloadAllow();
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
  pipelineOf(n) {
    return ticketPipeline(this.state, this.sw, n);
  }
  ladderOf(n) {
    return this.pipelineOf(n).ladder ?? DEFAULT_LADDER;
  }
  setPipeline(n, pipeline) {
    this.t(n).pipeline = pipeline;
  }
  workersOf(n, pipeline = this.pipelineOf(n)) {
    return pipeline.stages.find((s) => s.kind === 'work')?.agents ?? [];
  }
  roles(n, pipeline = this.pipelineOf(n)) {
    const workers = this.workersOf(n, pipeline).map((a) => a.role);
    return workers.length > 1 ? [...workers, 'merge'] : workers;
  }
  intRole(n, pipeline = this.pipelineOf(n)) {
    const workers = this.workersOf(n, pipeline);
    return workers.length === 1 ? workers[0].role : 'merge';
  }
  ownerOf(n, f, pipeline = this.pipelineOf(n)) {
    const file = f.replaceAll('\\', '/');
    const workers = this.workersOf(n, pipeline);
    const kind = this.testRe.test(file) ? 'tests' : 'source';
    const pattern = workers.find((a) => !['tests', 'source'].includes(a.owns) && new RegExp(a.owns, 'u').test(file));
    return (pattern ?? workers.find((a) => a.owns === kind))?.role;
  }
  baseOf(n) {
    return this.t(n).base ?? this.base;
  }
  coAuthor(model, n) {
    const provider = this.providerFor(n);
    if (provider.coAuthor) {
      return provider.coAuthor(model, this.cfg);
    }
    const override = providerOverride(this.cfg, provider.id, 'coAuthor', model);
    const name = override ?? `Claude ${model[0].toUpperCase()}${model.slice(1)}`;
    return `Co-Authored-By: ${name} <noreply@anthropic.com>`;
  }
  gatesList() {
    return (this.sw.ticketChecks ?? this.sw.checks ?? []).map((c) => `"${c}"`).join(', ');
  }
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
