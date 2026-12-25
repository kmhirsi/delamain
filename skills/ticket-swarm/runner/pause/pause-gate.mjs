import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { modelsInUse, providerEnv } from '../../providers/index.mjs';
import { SwarmBase } from '../loop/base.mjs';
import { SwitchError, UNKNOWN_RESET_MS, firstReset, nearReset, out } from '../ladder/backup.mjs';
import { ALL, autoPauseFor, clearPause, expired, readPause, readPauseFile, resetOf, writePause } from './pause.mjs';
import { cutAgents, probeUsage, sh } from '../run-files/proc.mjs';
import { hhmm, overLimit } from '../../agent-streams/usage/usage.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const HELD_MS = 1e3;
const PROBE_MS = 15 * 60e3;
const MIN_PAUSE_MS = 60e3;
const READING_MS = 10 * 60e3;

function joined(old, next) {
  const later = !old.until || (next.until && Date.parse(next.until) > Date.parse(old.until)) ? next : old;
  return { ...later, mode: [old.mode, next.mode].includes('hard') ? 'hard' : 'soft' };
}

export class SwarmPause extends SwarmBase {
  paused = null;
  startReading = null;

  tick() {
    this.takeChoice();
    this.takeTestJobs();
    this.checkPause();
  }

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
      this.ignoreUntil = before.until;
    }
    this.emit(`RESUMED (${why})`);
  }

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

  async uncut(n, what, job) {
    for await (const _ of loopWhile()) {
      this.checkPause();
      if (this.paused?.mode === 'hard') {
        await this.pauseGate();
      }
      const r = await job();
      if (!r.cut) {
        return r;
      }
      this.emit(`#${n} ${what} cut by the pause; it starts again on resume`);
    }
  }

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

  pauseAt() {
    return this.sw.autoPause ? (this.sw.autoPause.atPercent ?? 95) : 0;
  }

  overOf(provider, info, atPercent) {
    return overLimit(info, atPercent, Date.now(), modelsInUse(this.cfg, provider));
  }

  noteUsage(info) {
    if (info) {
      this.usage = info;
      this.usageAt = Date.now();
    }
  }

  noteLimit(info, provider = this.provider) {
    this.noteUsage(info);
    const at = this.pauseAt();
    const over = at ? this.overOf(provider, info, at) : null;
    if (!over || (this.ignoreUntil && over.resetsAt <= Date.parse(this.ignoreUntil))) {
      return;
    }
    if (this.backup) {
      this.markOut(provider.id, over.resetsAt);
      if (!this.bothOut()) {
        return;
      }
    }
    const resetsAt = (this.backup && this.nextReset()) || over.resetsAt;
    const limit = {
      percent: over.percent,
      window: over.window,
      resetsAt: new Date(resetsAt).toISOString(),
    };
    this.autoPause(autoPauseFor(limit, null, this.cfg));
  }

  autoPause(request) {
    if (!request) {
      return;
    }
    const now = new Date();
    const until =
      request.until && new Date(Math.max(Date.parse(request.until), now.getTime() + MIN_PAUSE_MS)).toISOString();
    const old = readPauseFile(this.dir, ALL);
    const held = old && !expired(old, now) ? old : null;
    if (held && held.by !== 'auto') {
      return;
    }
    const next = { ...request, until };
    const merged = held ? joined(held, next) : next;
    if (!held || merged.mode !== held.mode || merged.until !== held.until) {
      writePause(this.dir, ALL, merged);
    }
    this.checkPause();
  }

  async readStaleUsage(n) {
    const provider = this.providerFor(n);
    if (!provider.capabilities?.proactiveUsage || !provider.probeArgs) {
      return;
    }
    if (!this.pauseAt() || (this.usageAt && Date.now() - this.usageAt <= READING_MS)) {
      return;
    }
    this.probing ||= probeUsage(this.binOf(provider), provider.probeArgs, provider.parseUsage, providerEnv(provider));
    try {
      this.noteLimit(await this.probing, provider);
    } finally {
      this.probing = null;
    }
  }

  async usedUp(n) {
    const provider = this.providerFor(n);
    if (!provider.parseUsage || !provider.probeArgs) {
      return null;
    }
    const info = await probeUsage(this.binOf(provider), provider.probeArgs, provider.parseUsage, providerEnv(provider));
    this.noteUsage(info);
    return this.overOf(provider, info, 100);
  }

  async limitPause(why, limit, n) {
    const used = await this.usedUp(n);
    if (await this.switchOnLimit(n, why, used)) {
      limit.waited = why;
      return true;
    }
    if (used) {
      this.emit(`${limit.who} usage limit hit, no quota left in ${used.window}: ${why}`);
      this.noteLimit(this.usage, this.providerFor(n));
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

  markOut(id, resetsAt) {
    this.limits.set(id, resetsAt ?? Date.now() + UNKNOWN_RESET_MS);
  }

  bothOut() {
    const now = Date.now();
    return [this.provider.id, this.backup].every((id) => out(id, this.limits, now));
  }

  ownWait(id) {
    return this.backup && !this.bothOut() ? nearReset(id, this.limits, Date.now(), this.sw.backupWaitMin) : null;
  }

  waitLeft(id, newAttempt) {
    if (newAttempt) {
      return this.chooseNow() ? null : this.ownWait(id);
    }
    return this.backup ? this.ownWait(id) : nearReset(id, this.limits, Date.now(), this.sw.backupWaitMin);
  }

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

  nextReset() {
    return firstReset([this.provider.id, this.backup], this.limits, Date.now());
  }

  pauseUntilReset() {
    const at = this.nextReset();
    if (at !== null) {
      const reason = 'out of usage, waiting for a reset';
      this.autoPause({ mode: 'soft', until: new Date(at).toISOString(), reason, by: 'auto' });
    }
    return at;
  }

  async readStartUsage() {
    const { id, probeArgs, parseUsage } = this.provider;
    if (!probeArgs) {
      return;
    }
    const info = await probeUsage(this.bin, probeArgs, parseUsage, providerEnv(this.provider));
    const over = this.overOf(this.provider, info, this.pauseAt() || 100);
    if (over) {
      this.markOut(id, over.resetsAt);
      this.emit(`${id} out of usage at start until ${hhmm(over.resetsAt)}`);
    } else {
      this.noteUsage(info);
    }
  }

  async awaitProvider(n) {
    this.takeChoice();
    if (!this.backup || this.t(n).provider) {
      return;
    }
    this.startReading ||= this.readStartUsage();
    await this.startReading;
    for await (const _ of loopWhile(() => this.backup && !this.chooseNow())) {
      if (!this.bothOut()) {
        await this.waitReset(n, this.provider.id, undefined, { newAttempt: true });
        continue;
      }
      const until = this.pauseUntilReset();
      await this.pauseGate();
      this.takeChoice();
      if (until === null || Date.now() < until) {
        return;
      }
    }
  }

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
