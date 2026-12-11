// The runner's side of a pause: it follows the pause files, holds each start while one is there, cuts the agents
// on a hard pause, and writes the auto pause at the plan's usage limit.
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { providerEnv } from '../../providers/index.mjs';
import { SwarmBase } from '../loop/base.mjs';
import { SwitchError, UNKNOWN_RESET_MS, firstReset, nearReset, out } from '../ladder/backup.mjs';
import { ALL, autoPauseFor, clearPause, expired, readPause, readPauseFile, resetOf, writePause } from './pause.mjs';
import { cutAgents, probeUsage, sh } from '../run-files/proc.mjs';
import { hhmm, overLimit } from '../../agent-streams/usage/usage.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

/** How often a held step looks again; the heartbeat looks too. */
const HELD_MS = 5e3;
/** How often an auto pause with no reset time tries a call. */
const PROBE_MS = 15 * 60e3;
/** An auto pause lasts at least this long, so a wrong reset time cannot loop the agents. */
const MIN_PAUSE_MS = 60e3;
/** A usage reading older than this is read again before an agent starts. */
const READING_MS = 10 * 60e3;

/** One auto pause from the one in the file and a new one: hard wins, and the later known end. */
function joined(old, next) {
  const later = !old.until || (next.until && Date.parse(next.until) > Date.parse(old.until)) ? next : old;
  return { ...later, mode: [old.mode, next.mode].includes('hard') ? 'hard' : 'soft' };
}

export class SwarmPause extends SwarmBase {
  /** @type {import('./pause.mjs').Pause | null} The pause that holds now. */
  paused = null;
  /** @type {Promise<void> | null} The usage read of the priority Provider at the start. */
  startReading = null;

  /** Runs with each heartbeat. */
  tick() {
    this.takeChoice();
    this.takeTestJobs();
    this.checkPause();
  }

  /** Read the pause files, remove those whose time has passed, and act on a change. */
  checkPause(now = new Date()) {
    for (const name of [this.key, ALL]) {
      const p = readPauseFile(this.dir, name);
      if (p && expired(p, now)) {
        clearPause(this.dir, name);
      }
    }
    const before = this.paused;
    this.paused = readPause(this.dir, this.key, now);
    if (this.paused) {
      this.followPause(before, this.paused);
    } else if (before) {
      this.followResume(before, now);
    }
  }

  followPause(before, next) {
    const changed = ['mode', 'reason', 'until'].some((k) => before?.[k] !== next[k]);
    if (!before) {
      this.probedAt = Date.now();
    }
    if (changed) {
      const until = next.until ? hhmm(Date.parse(next.until)) : 'manual';
      this.emit(`PAUSED ${next.mode} (${next.reason}) until ${until}`);
    }
    if (next.mode === 'hard' && before?.mode !== 'hard') {
      cutAgents();
    }
    if (next.by === 'auto' && !next.until && Date.now() - this.probedAt >= PROBE_MS) {
      this.probedAt = Date.now();
      void this.probeLimit();
    }
  }

  followResume(before, now) {
    let why = this.resumeWhy ?? 'pause removed';
    this.resumeWhy = null;
    if (before.until && expired(before, now)) {
      why = before.by === 'auto' ? 'limit reset' : 'until reached';
    } else if (before.by === 'auto' && before.until) {
      this.ignoreUntil = before.until; // the owner resumed early: this window's readings pause no more
    }
    this.emit(`RESUMED (${why})`);
  }

  /** The smallest model call: when it succeeds, the limit is over and the auto pause ends. */
  async probeLimit() {
    const args = this.provider.limitProbeArgs;
    if (!args) {
      return;
    }
    try {
      const env = providerEnv(this.provider);
      const r = await sh(this.bin, args, { cwd: tmpdir(), timeoutMs: 120e3, env });
      if (r.code === 0 && !JSON.parse(r.out).is_error && readPauseFile(this.dir, ALL)?.by === 'auto') {
        this.resumeWhy = 'probe ok';
        clearPause(this.dir, ALL);
        this.checkPause();
      }
    } catch (error) {
      console.error(`limit probe failed: ${error.message}`);
    }
  }

  /**
   * Hold a step while the run is paused. `onHold` runs once when it has to wait.
   * Returns the milliseconds it waited on an auto pause.
   */
  async pauseGate(onHold) {
    this.checkPause();
    if (!this.paused) {
      return 0;
    }
    onHold?.();
    const t0 = Date.now();
    let auto = false;
    for await (const _ of loopWhile(() => this.paused)) {
      auto ||= this.paused.by === 'auto';
      await sleep(HELD_MS);
      this.checkPause();
    }
    return auto ? Date.now() - t0 : 0;
  }

  /** `swarm.autoPause.atPercent` (default 95), or 0 when there is no `swarm.autoPause`. */
  pauseAt() {
    return this.sw.autoPause ? (this.sw.autoPause.atPercent ?? 95) : 0;
  }

  /** Keep the newest usage reading, from an agent stream or a `/usage` read. */
  noteUsage(info) {
    if (info) {
      this.usage = info;
      this.usageAt = Date.now();
    }
  }

  /**
   * A usage reading of `provider`: pause every run when a window is at the threshold. With the backup on and
   * usage left on the other Provider, only `provider` counts as out and no pause is written.
   */
  noteLimit(info, provider = this.provider) {
    this.noteUsage(info);
    const at = this.pauseAt();
    const over = at ? overLimit(info, at) : null;
    if (!over || (this.ignoreUntil && over.resetsAt <= Date.parse(this.ignoreUntil))) {
      return;
    }
    if (this.backup) {
      this.markOut(provider.id, over.resetsAt);
      if (!this.bothOut()) {
        return;
      }
    }
    // With the backup on, nothing to switch to: the pause ends at the first reset.
    const resetsAt = (this.backup && this.nextReset()) || over.resetsAt;
    const limit = {
      percent: over.percent,
      window: over.window,
      resetsAt: new Date(resetsAt).toISOString(),
    };
    this.autoPause(autoPauseFor(limit, null, this.cfg));
  }

  /** Write an auto pause for every run. The owner's own `--all` pause stays as it is. */
  autoPause(request) {
    if (!request) {
      return;
    }
    const now = new Date();
    const until =
      request.until && new Date(Math.max(Date.parse(request.until), now.getTime() + MIN_PAUSE_MS)).toISOString();
    const old = readPauseFile(this.dir, ALL);
    const held = old && !expired(old, now) ? old : null;
    if (held?.by === 'user') {
      return;
    }
    const next = { ...request, until };
    const merged = held ? joined(held, next) : next;
    if (!held || merged.mode !== held.mode || merged.until !== held.until) {
      writePause(this.dir, ALL, merged);
    }
    this.checkPause();
  }

  /** Before an agent starts: read a stale plan usage again when the provider supports proactive usage checks. */
  async readStaleUsage(n) {
    const provider = this.providerFor(n);
    if (!provider.capabilities?.proactiveUsage || !provider.probeArgs) {
      return;
    }
    if (!this.pauseAt() || (this.usageAt && Date.now() - this.usageAt <= READING_MS)) {
      return;
    }
    // Parallel callers share one read.
    this.probing ||= probeUsage(this.binOf(provider), provider.probeArgs, provider.parseUsage, providerEnv(provider));
    try {
      this.noteLimit(await this.probing, provider);
    } finally {
      this.probing = null;
    }
  }

  /**
   * A fresh usage reading after a failed run: its window with no quota left, else null. Only for a Provider with
   * its own `parseUsage`: the error text of its limit is unknown.
   */
  async usedUp(n) {
    const provider = this.providerFor(n);
    if (!provider.parseUsage || !provider.probeArgs) {
      return null;
    }
    const info = await probeUsage(this.binOf(provider), provider.probeArgs, provider.parseUsage, providerEnv(provider));
    this.noteUsage(info);
    return overLimit(info, 100);
  }

  /**
   * A usage-limit error is no failure. With `swarm.autoPause` it pauses every run, hard. Without it, wait 10 min,
   * at most 36 times per limit message (a new reset time starts a new count). True when the agent must run again.
   */
  async limitPause(why, limit, n) {
    const used = await this.usedUp(n);
    if (await this.switchOnLimit(n, why, used)) {
      limit.waited = why;
      return true;
    }
    if (used) {
      this.emit(`${limit.who} usage limit hit, no quota left in ${used.window}: ${why}`);
      this.noteLimit(this.usage, this.providerFor(n)); // with `swarm.autoPause`, pauses until the reset
      return this.paused ? true : this.waitLimit(`no quota until ${used.resetsAt}`, limit);
    }
    const request = autoPauseFor(null, why, this.cfg);
    if (request) {
      this.emit(`${limit.who} usage limit hit: ${why}`);
      this.autoPause(request);
      return true;
    }
    return this.providerFor(n).isRateLimited(why) && this.waitLimit(why, limit);
  }

  /** Note Provider `id` out of usage until `resetsAt` (ms or ISO text; null: unknown, counted as one hour). */
  markOut(id, resetsAt) {
    this.limits.set(id, resetsAt ?? Date.now() + UNKNOWN_RESET_MS);
  }

  /** True when the priority and the backup Provider are both out of usage. */
  bothOut() {
    const now = Date.now();
    return [this.provider.id, this.backup].every((id) => out(id, this.limits, now));
  }

  /**
   * The ms ticket `n` alone has to wait for Provider `id`: its reset is near and the other Provider has usage.
   * Else null (with both out the whole swarm pauses instead).
   */
  ownWait(id) {
    return this.backup && !this.bothOut() ? nearReset(id, this.limits, Date.now(), this.sw.backupWaitMin) : null;
  }

  /** The ms a wait for Provider `id` that has begun still has to go; null when it ends. */
  waitLeft(id, newAttempt) {
    // An attempt that has not started follows a new choice at once.
    if (newAttempt) {
      return this.chooseNow() ? null : this.ownWait(id);
    }
    // A running attempt keeps its wait when the backup is turned off: that is for the next attempt.
    return this.backup ? this.ownWait(id) : nearReset(id, this.limits, Date.now(), this.sw.backupWaitMin);
  }

  /**
   * Hold ticket `n`, and no other, until the near reset of Provider `id`. `onHold` runs once when it has to wait.
   * Returns the milliseconds it waited.
   */
  async waitReset(n, id, onHold, { newAttempt = false } = {}) {
    let ms = this.ownWait(id);
    if (ms === null) {
      return 0;
    }
    onHold?.();
    const t0 = Date.now();
    const choice = () => `${this.provider.id} ${this.backup}`;
    const chosen = choice();
    let said = 0;
    for await (const _ of loopWhile(() => ms !== null)) {
      const at = Date.now() + ms;
      if (Math.abs(at - said) > 1000) {
        said = at;
        this.emit(`#${n} ${id} out of usage: waiting for its reset at ${hhmm(at)}`);
      }
      // In steps, to see a new choice; the last step is never shorter than one.
      await sleep(ms > 2 * HELD_MS ? HELD_MS : ms);
      this.takeChoice();
      ms = this.waitLeft(id, newAttempt);
    }
    if (!out(id, this.limits, Date.now())) {
      this.emit(`#${n} RESUMED (${id} reset)`);
    } else if (newAttempt && choice() !== chosen) {
      this.emit(`#${n} RESUMED (new provider choice)`);
    }
    return Date.now() - t0;
  }

  /**
   * With the backup on, ticket `n` out of usage on its Provider (a usage reading `used` with no quota left, or a
   * usage-limit error `why`) throws a SwitchError to start again on the other one. A crash, a sign-in error or
   * a failed run is no usage limit: it does not switch. With a reset at most `swarm.backupWaitMin` away this
   * ticket waits instead, and with both Providers out the swarm pauses: true when the agent must run again on the
   * same Provider.
   */
  async switchOnLimit(n, why, used) {
    const provider = this.providerFor(n);
    if (!this.backup || !(used || provider.isRateLimited(why))) {
      return false;
    }
    this.markOut(provider.id, used?.resetsAt ?? resetOf(why, new Date()));
    if (this.bothOut()) {
      return this.pauseUntilReset() !== null;
    }
    if (await this.waitReset(n, provider.id)) {
      return true;
    }
    const next = this.chooseNow();
    if (!next || next === provider.id) {
      return false;
    }
    this.emit(`#${n} ${provider.id} out of usage: switching to ${next}`);
    throw new SwitchError(provider.id, next, why);
  }

  /** After a wait for a reset: switch ticket `n` when the other Provider reset first and its own is still far off. */
  switchAfterWait(n, limit) {
    const why = limit.waited;
    limit.waited = '';
    if (!why || !this.backup) {
      return;
    }
    const { id } = this.providerFor(n);
    const next = this.chooseNow();
    const now = Date.now();
    const stays = !out(id, this.limits, now) || nearReset(id, this.limits, now, this.sw.backupWaitMin) !== null;
    if (next && next !== id && !stays) {
      this.emit(`#${n} ${id} out of usage: switching to ${next}`);
      throw new SwitchError(id, next, why);
    }
  }

  /** The first reset to come of the priority and the backup Provider, as ms; null when neither is out. */
  nextReset() {
    return firstReset([this.provider.id, this.backup], this.limits, Date.now());
  }

  /** Pause until the first reset; the pause ends by itself. Returns that time as ms, null when none is to come. */
  pauseUntilReset() {
    const at = this.nextReset();
    if (at !== null) {
      const reason = 'out of usage, waiting for a reset';
      this.autoPause({ mode: 'soft', until: new Date(at).toISOString(), reason, by: 'auto' });
    }
    return at;
  }

  /** With the backup on, read the usage of the priority Provider: empty at the start, it counts as out. */
  async readStartUsage() {
    const { id, probeArgs, parseUsage } = this.provider;
    if (!probeArgs) {
      return;
    }
    const info = await probeUsage(this.bin, probeArgs, parseUsage, providerEnv(this.provider));
    const over = overLimit(info, this.pauseAt() || 100);
    if (over) {
      this.markOut(id, over.resetsAt);
      this.emit(`${id} out of usage at start until ${hhmm(over.resetsAt)}`);
    } else {
      this.noteUsage(info);
    }
  }

  /** Before a new attempt at ticket `n` takes its Provider: wait while `chooseProvider` has none. */
  async awaitProvider(n) {
    this.takeChoice();
    if (!this.backup || this.t(n).provider) {
      return;
    }
    this.startReading ||= this.readStartUsage(); // parallel tickets share one read
    await this.startReading;
    for await (const _ of loopWhile(() => this.backup && !this.chooseNow())) {
      if (!this.bothOut()) {
        // The backup has usage: only this attempt waits.
        await this.waitReset(n, this.provider.id, undefined, { newAttempt: true });
        continue;
      }
      const until = this.pauseUntilReset();
      await this.pauseGate();
      this.takeChoice();
      // Resumed before the reset: the owner wants the attempt to start now.
      if (until === null || Date.now() < until) {
        return;
      }
    }
  }

  /** Wait 10 min on the limit message `why`; false after 36 waits on it. */
  async waitLimit(why, limit) {
    if (why !== limit.why) {
      limit.why = why;
      limit.waits = 0;
    }
    if (++limit.waits > 36) {
      return false;
    }
    this.emit(`${limit.who} usage limit hit, waiting 10 min: ${why}`);
    await sleep(600e3);
    return true;
  }
}
