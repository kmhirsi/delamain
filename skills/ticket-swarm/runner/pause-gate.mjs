// The runner's side of a pause: it follows the pause files, holds each start while one is there, cuts the agents
// on a hard pause, and writes the auto pause at the plan's usage limit.
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { providerEnv } from '../providers/index.mjs';
import { SwarmBase } from './base.mjs';
import { SwitchError, UNKNOWN_RESET_MS, chooseProvider } from './backup.mjs';
import { ALL, autoPauseFor, clearPause, expired, readPause, readPauseFile, resetOf, writePause } from './pause.mjs';
import { cutAgents, probeUsage, sh } from './proc.mjs';
import { hhmm, overLimit } from './usage.mjs';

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

  /** Runs with each heartbeat. */
  tick() {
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
    while (this.paused) {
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
   * usage left on the other Provider, only `provider` counts as out: new attempts take the other one.
   */
  noteLimit(info, provider = this.provider) {
    this.noteUsage(info);
    const at = this.pauseAt();
    const over = at ? overLimit(info, at) : null;
    if (!over || (this.ignoreUntil && over.resetsAt <= Date.parse(this.ignoreUntil))) {
      return;
    }
    if (this.backup && this.markOut(provider.id, over.resetsAt)) {
      return;
    }
    const limit = { percent: over.percent, window: over.window, resetsAt: new Date(over.resetsAt).toISOString() };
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
    this.switchOnLimit(n, why, used);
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

  /**
   * Note Provider `id` out of usage until `resetsAt` (ms or ISO text; null: unknown, counted as one hour).
   * Returns the Provider a new attempt takes now, or null when none has usage left.
   */
  markOut(id, resetsAt) {
    this.limits.set(id, resetsAt ?? Date.now() + UNKNOWN_RESET_MS);
    return chooseProvider({ priority: this.provider.id, backup: this.backup, limits: this.limits, now: Date.now() });
  }

  /**
   * With the backup on, ticket `n` out of usage on its Provider (a usage reading `used` with no quota left, or a
   * usage-limit error `why`) throws a SwitchError to start again on the other one. A crash, a sign-in error or
   * a failed run is no usage limit: it does not switch. Both out: no switch, the pause goes on as before.
   */
  switchOnLimit(n, why, used) {
    const provider = this.providerFor(n);
    if (!this.backup || !(used || provider.isRateLimited(why))) {
      return;
    }
    const next = this.markOut(provider.id, used?.resetsAt ?? resetOf(why, new Date()));
    if (next && next !== provider.id) {
      this.emit(`#${n} ${provider.id} out of usage: switching to ${next}`);
      throw new SwitchError(provider.id, next, why);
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
