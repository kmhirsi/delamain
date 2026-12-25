import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isAlive } from '../home/webui-repos.mjs';
import { keepAwake } from './webui-awake.mjs';
import { readStatus, selfOf, serveOff, serveOn, servesOf, stepsOf } from './webui-tailscale.mjs';

const READ_MS = 30_000;
const LOOK_MS = 2_500;
const FIRST_PORT = 443;
const NEXT_PORT = 8443;
const PORT_TRIES = 200;
const DEAD_AFTER = 2;
const NEEDED = new Set(['installed', 'signed-in', 'https']);
const FUNNEL =
  'Remote control was turned off: Tailscale Funnel was on for a Delamain port, which opens it to the internet. Turn Funnel off, then turn Remote control on again.';

const swarmDir = (home) => path.join(home, '.claude', 'swarm');
const settingFile = (home) => path.join(swarmDir(home), 'remote.json');
const claimDir = (home) => path.join(swarmDir(home), 'remote');
const claimFile = (home, port) => path.join(claimDir(home), `${port}.json`);

const keyOf = (root) => {
  const full = path.resolve(root);
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(draft, file);
};

export function readSetting(home) {
  const saved = readJson(settingFile(home));
  return { on: saved?.on === true, awake: saved?.awake !== false };
}

const reasonOf = (home) => readJson(settingFile(home))?.reason ?? null;

export function writeSetting(home, change) {
  const next = { ...readSetting(home), reason: reasonOf(home), ...change };
  const { reason, ...setting } = next;
  writeJson(settingFile(home), reason ? next : setting);
  return setting;
}

const claimRecords = (home) => {
  let names;
  try {
    names = readdirSync(claimDir(home));
  } catch {
    return [];
  }
  return names
    .filter((name) => /^\d+\.json$/u.test(name))
    .map((name) => {
      const port = Number(name.slice(0, -'.json'.length));
      const saved = readJson(claimFile(home, port));
      return { port, root: saved?.root, target: saved?.target };
    })
    .filter((claim) => typeof claim.root === 'string')
    .toSorted((a, b) => a.port - b.port);
};

export const claims = (home) => claimRecords(home).map(({ port, root }) => ({ port, root }));

const createClaim = (home, port, root) => {
  try {
    writeFileSync(claimFile(home, port), `${JSON.stringify({ root })}\n`, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
};

export function claimPort({ home, root, taken }) {
  const full = path.resolve(root);
  const busy = new Set(taken);
  const mine = claimRecords(home).filter((claim) => keyOf(claim.root) === keyOf(full));
  const kept = mine.find((claim) => !busy.has(claim.port));
  if (kept) return kept.port;
  for (const claim of mine) rmSync(claimFile(home, claim.port), { force: true });
  mkdirSync(claimDir(home), { recursive: true });
  for (let at = 0; at < PORT_TRIES; at += 1) {
    const port = at === 0 ? FIRST_PORT : NEXT_PORT + at - 1;
    if (!busy.has(port) && createClaim(home, port, full)) return port;
  }
  throw new Error('There is no free port for Remote control');
}

const problemOf = ({ error, link, command }) => ({
  words: error,
  ...(link ? { link } : {}),
  ...(command ? { command } : {}),
});

const originOf = (machine, port) => `https://${machine}${port === FIRST_PORT ? '' : `:${port}`}`;

const blank = () => ({ state: 'off', steps: [], url: null, repos: [], login: null, machine: null, error: null });

const isReady = (steps) => steps.every((step) => !NEEDED.has(step.id) || step.state === 'done');
const isSetUp = (steps) => steps.every((step) => step.state === 'done');

const inTurn = (items, job) => items.reduce((done, item) => done.then(() => job(item)), Promise.resolve());

export function remoteControl({
  home,
  root,
  port,
  find = () => null,
  run = find(),
  spawn,
  platform = process.platform,
  alive = isAlive,
  now = Date.now,
}) {
  const keeper = spawn ? keepAwake({ platform, pid: process.pid, spawn }) : null;
  let view = blank();
  let active = false;
  let closed = false;
  let readAt = 0;
  let lookedAt = 0;
  let peers = [];
  let queue = Promise.resolve();
  let waiting = 0;
  const fails = new Map();

  const later = (job) => {
    waiting += 1;
    const done = queue.then(job).finally(() => {
      waiting -= 1;
    });
    queue = done.catch(() => {});
    return done;
  };

  const wake = () => {
    const { on, awake } = readSetting(home);
    if (!closed && on && awake) keeper?.hold();
    else keeper?.release();
  };

  const awakeState = () => {
    const { on, awake } = readSetting(home);
    const held = on && awake ? keeper?.state() : null;
    return { wanted: awake, held: held?.held ?? false, error: held?.error ?? null };
  };

  const isMine = (claim) => keyOf(claim.root) === keyOf(root);
  const served = (entry, claim) =>
    entry.target === String(claim.target) || (isMine(claim) && entry.target === String(port()));
  const removable = (entry, claim) => entry.funnel || served(entry, claim);

  const answers = async (claim, target) => {
    if (!target) return false;
    try {
      return await alive({ root: claim.root, port: Number(target) });
    } catch {
      return false;
    }
  };

  const serveEntries = async () => {
    const r = await run(['serve', 'status', '--json']);
    if (r.code === 0) {
      try {
        return { serves: servesOf(JSON.parse(r.stdout)) };
      } catch {
        return { failed: 'Tailscale gave a serve status that Delamain cannot read' };
      }
    }
    return { failed: r.stderr.trim() || r.stdout.trim() || `tailscale stopped with code ${r.code}` };
  };

  const removeEntries = async () => {
    if (!run) return null;
    const { serves, failed } = await serveEntries();
    if (failed) return { words: failed };
    let problem = null;
    await inTurn(claimRecords(home), async (claim) => {
      const entry = serves.find((one) => one.port === claim.port);
      if (!entry || !removable(entry, claim)) return;
      const result = await serveOff({ run, port: claim.port });
      if (!result.ok) problem = problemOf(result);
    });
    return problem;
  };

  const switchOff = async () => {
    active = false;
    fails.clear();
    view = blank();
    wake();
    view.error = await removeEntries();
  };

  const stopForFunnel = async (serves) => {
    const ports = new Set(claimRecords(home).map((claim) => claim.port));
    if (!serves.some((entry) => entry.funnel && ports.has(entry.port))) return false;
    writeSetting(home, { on: false, reason: FUNNEL });
    await switchOff();
    return true;
  };

  const check = async (serves, claim) => {
    const entry = serves.find((one) => one.port === claim.port);
    if (!entry || !removable(entry, claim) || (await answers(claim, entry.target))) {
      fails.delete(claim.port);
      return;
    }
    const count = (fails.get(claim.port) ?? 0) + 1;
    fails.set(claim.port, count);
    if (count < DEAD_AFTER) return;
    const result = await serveOff({ run, port: claim.port });
    if (result.ok) fails.delete(claim.port);
  };

  const sweep = (serves) =>
    inTurn(
      claimRecords(home).filter((claim) => !isMine(claim)),
      (claim) => check(serves, claim),
    );

  const failed = (error) => {
    view = { ...view, state: 'error', url: null, error };
  };

  const serveOwn = async (serves) => {
    const own = port();
    const taken = serves
      .filter((entry) => {
        if (entry.target === String(own)) return false;
        return !claimRecords(home).some((claim) => claim.port === entry.port && isMine(claim) && served(entry, claim));
      })
      .map((entry) => entry.port);
    const at = claimPort({ home, root, taken });
    const claim = claimRecords(home).find((one) => one.port === at);
    const entry = serves.find((one) => one.port === at);
    const keep = entry && (entry.target === String(own) || (await answers(claim, entry.target)));
    const saveTarget = () => writeJson(claimFile(home, at), { root: path.resolve(root), target: own });
    if (entry?.target === String(own)) saveTarget();
    let shown = serves;
    if (!keep) {
      const result = await serveOn({ run, port: at, target: own });
      if (!result.ok) return failed(problemOf(result));
      saveTarget();
      const after = await serveEntries();
      if (after.failed) return failed({ words: after.failed });
      if (await stopForFunnel(after.serves)) return undefined;
      shown = after.serves;
    }
    view = { ...view, state: 'on', url: `${originOf(view.machine, at)}/`, repos: reposOf(shown), error: null };
    return undefined;
  };

  const reposOf = (serves) =>
    claimRecords(home)
      .filter((claim) => serves.some((entry) => entry.port === claim.port && !entry.funnel && served(entry, claim)))
      .map((claim) => ({
        name: path.basename(claim.root),
        url: `${originOf(view.machine, claim.port)}/`,
        here: isMine(claim),
      }))
      .toSorted((a, b) => Number(b.here) - Number(a.here));

  const readSteps = async () => {
    run ??= find();
    const status = run ? await readStatus(run) : null;
    const self = status ? selfOf(status) : null;
    peers = self?.peers ?? [];
    view = {
      ...view,
      steps: stepsOf({ found: Boolean(run), self }),
      login: self?.login ?? null,
      machine: self?.machine ?? null,
    };
    return status;
  };

  const lookNow = async () => {
    if (closed) return;
    if (!readSetting(home).on) {
      await readSteps();
      return;
    }
    if (view.state === 'setup') await refresh();
    if (view.state !== 'on') return;
    const { serves } = await serveEntries();
    if (serves) view = { ...view, repos: reposOf(serves) };
  };

  const readAll = async () => {
    const status = await readSteps();
    const ready = isReady(view.steps);
    let serves = [];
    if (status) {
      const read = await serveEntries();
      if (read.failed) return failed({ words: read.failed });
      serves = read.serves;
      if (await stopForFunnel(serves)) return undefined;
      await sweep(serves);
    }
    if (!ready) {
      view = { ...view, state: 'setup', url: null, error: null };
      return undefined;
    }
    return serveOwn(serves);
  };

  const refresh = async () => {
    active = true;
    readAt = Number(now());
    try {
      await readAll();
    } catch (error) {
      failed({ words: error.message });
    }
  };

  const follow = async () => {
    if (closed) return;
    wake();
    if (!readSetting(home).on) {
      if (active) await switchOff();
      return;
    }
    if (!active) view = { ...blank(), state: 'starting' };
    if (!active || Number(now()) - readAt >= READ_MS) await refresh();
  };

  const state = () => {
    const { on } = readSetting(home);
    if (!on) {
      const reason = reasonOf(home);
      return {
        on,
        ...blank(),
        state: isSetUp(view.steps) ? 'off' : 'setup',
        ready: isReady(view.steps),
        steps: view.steps,
        login: view.login,
        machine: view.machine,
        devices: [],
        awake: awakeState(),
        error: reason ? { words: reason } : view.state === 'off' ? view.error : null,
      };
    }
    const shown = view.state === 'off' ? { ...view, state: 'starting', error: null } : view;
    return { on, ...shown, devices: [], awake: awakeState() };
  };

  return {
    tick: () => later(follow),
    look() {
      if (waiting > 0 || Number(now()) - lookedAt < LOOK_MS) return Promise.resolve();
      lookedAt = Number(now());
      return later(lookNow);
    },
    turn(on) {
      writeSetting(home, { on, reason: null });
      wake();
      if (on) {
        return later(async () => {
          if (closed || !readSetting(home).on) return;
          view = { ...view, state: 'starting', error: null };
          await refresh();
        });
      }
      return later(switchOff);
    },
    state,
    keep(awake) {
      writeSetting(home, { awake });
      wake();
    },
    async reach() {
      if (!run) return null;
      const read = await serveEntries();
      return read.failed ? read : { claims: claims(home), serves: read.serves, machine: view.machine };
    },
    devices: (addresses) =>
      [...new Set(addresses)].map((address) => {
        const peer = peers.find((one) => one.ips.includes(address));
        return peer ? { name: peer.name.split('.')[0], os: peer.os } : { name: address, os: '' };
      }),
    trust() {
      if (closed || view.state !== 'on' || !readSetting(home).on) return null;
      return { origin: new URL(view.url).origin, login: view.login };
    },
    close() {
      closed = true;
      keeper?.release();
      return later(async () => {
        const joined = active;
        active = false;
        view = blank();
        if (!run || !joined) return;
        const { serves } = await serveEntries();
        await inTurn(claimRecords(home).filter(isMine), async (claim) => {
          if (serves?.some((entry) => entry.port === claim.port && entry.target === String(port()))) {
            await serveOff({ run, port: claim.port });
          }
        });
      });
    },
  };
}
