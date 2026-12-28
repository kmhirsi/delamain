import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { configOf } from '../../health/index.mjs';
import { ownRepo } from '../../journeys/own-repo.mjs';
import { captureRunning, processAlive, readJson, recaptureOn, writeAtomic } from '../../runner/interface-files.mjs';
import { hiddenSpawn, killTree, loopWhile, sh } from '../../runner/interface-processes.mjs';
import { MAP_DOC } from '../../health/architecture-record.mjs';
import { mapRun } from '../codebase/webui-codebase-map.mjs';
import { readRuns } from '../codebase/webui-codebase-runs.mjs';
import { journeyStatus, startCapture } from '../server/webui-journeys.mjs';
import { logOf, mapCause, mapFact, uiFact, uxCause, uxFact, ViewError } from './webui-plan-view-facts.mjs';

export const PARTS = ['ux', 'ui', 'map'];
const LOOK_MS = 10_000;
const TICK_MS = 1000;
const CAPTURE_MS = 45 * 60e3;
const ROUNDS = 3;
const MAP_S = 4 * 60;
const UPDATE_FILE = path.join('.claude', 'swarm', 'views-update.json');
const KEYED = [
  '.claude/journeys/capture.json',
  '.claude/journeys/explore.json',
  '.claude/journeys/index.html',
  '.claude/swarm/discovery/map-update.draft',
  MAP_DOC,
];

const later = (ms) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const changedAt = (file) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

const inGit = (dir) => existsSync(path.join(dir, '.git')) || (path.dirname(dir) !== dir && inGit(path.dirname(dir)));

const spentOf = (name, part) => part.seconds ?? part.now?.seconds ?? (name === 'ux' ? 60 : MAP_S);

const NO_GIT = Object.fromEntries(PARTS.map((name) => [name, { state: 'none', cause: 'no-git' }]));

async function headOf(root) {
  const { code, out } = await sh('git', ['rev-parse', 'HEAD'], { cwd: root });
  return code === 0 ? out.trim() : null;
}

function killAt(root) {
  const pid = captureRunning(root)?.pid;
  if (pid) {
    killTree({ pid, kill: (signal) => process.kill(pid, signal) });
  }
}

function secondsOf(run) {
  const end = run?.endedAt ?? run?.steps.find((step) => step.id === 'review')?.startedAt;
  return end ? (Date.parse(end) - Date.parse(run.startedAt)) / 1000 : null;
}

const mapRuns = (root) => readRuns(root).filter(({ kind, mode }) => kind === 'map' && mode === 'update');

export function stateOf(parts, names = PARTS) {
  const has = (...states) => names.some((name) => states.includes(parts[name].state));
  if (has('running')) {
    return 'running';
  }
  if (has('checking')) {
    return 'checking';
  }
  if (has('failed', 'stopped')) {
    return 'failed';
  }
  return has('behind') ? 'behind' : 'ok';
}

const REAL = {
  journeys: journeyStatus,
  capture: startCapture,
  capturing: captureRunning,
  stopCapture: killAt,
  mapFact,
  uiFact,
  updateMap: mapRun,
  mapRuns,
  inGit,
  headOf,
  alive: processAlive,
  pause: later,
  now: Date.now,
};

export function makeViews({ root, own = ownRepo(root), ...given }) {
  const d = { ...REAL, ...given };
  const heard = new Set();
  const file = path.join(root, UPDATE_FILE);
  let facts = null;
  let key = null;
  let head = null;
  let lookedAt = 0;
  let looking = null;
  let job = null;
  let watching = null;
  let record = readJson(file);
  let skipped = false;
  let starting = false;
  let live = { at: 0, value: null };

  const tell = () => heard.forEach((fn) => fn());

  const save = (patch) => {
    record = { ...record, ...patch };
    writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
  };
  const mark = (name, patch) => save({ parts: { ...record.parts, [name]: { ...record.parts?.[name], ...patch } } });

  const recordNow = () => (record?.pid === process.pid ? record : (readJson(file) ?? record));
  const elsewhere = () => {
    const kept = recordNow();
    const young = kept && !kept.endedAt && d.now() - Date.parse(kept.startedAt) < ROUNDS * CAPTURE_MS;
    return Boolean(young && kept.pid !== process.pid && d.alive(kept.pid));
  };

  const readers = {
    ux: async () => uxFact(root, d.journeys(root, { own }), own),
    ui: async () => d.uiFact(root),
    map: async () => d.mapFact(root),
  };

  async function read(name) {
    try {
      return await readers[name]();
    } catch (error) {
      return { state: 'failed', why: 'Its state could not be read.', log: String(error?.message ?? error) };
    }
  }

  const readAll = async () => {
    const [ux, ui, map] = await Promise.all(PARTS.map(read));
    return { ux, ui, map };
  };

  const standing = () => stateOf(partsNow());

  function look({ force = false } = {}) {
    if (looking) {
      return force ? looking.then(() => look({ force })) : looking;
    }
    looking = (async () => {
      const was = facts && standing();
      if (!d.inGit(root)) {
        facts = NO_GIT;
        lookedAt = d.now();
        return was;
      }
      head = await d.headOf(root);
      const next = [head, ...KEYED.map((one) => changedAt(path.join(root, one)))].join('|');
      if (force || next !== key) {
        facts = await readAll();
        key = next;
      }
      lookedAt = d.now();
      return was;
    })().finally(() => {
      looking = null;
    });
    return looking.then((was) => {
      const is = standing();
      watchCapture();
      if (was !== is) {
        tell();
      }
      return is;
    });
  }

  function watchCapture() {
    if (!job && !watching && d.capturing(root)) {
      watching = idle()
        .then(() => {
          watching = null;
          return look({ force: true });
        })
        .catch(() => {
          watching = null;
        });
    }
  }

  async function idle(until = Infinity) {
    if (!d.capturing(root)) {
      return;
    }
    if (d.now() > until) {
      d.stopCapture(root);
      throw new ViewError('Chrome took more than 45 minutes and was stopped.');
    }
    await d.pause(TICK_MS);
    await idle(until);
  }

  const works = {
    async ux(fact) {
      let todo = fact;
      if (d.capturing(root) || fact.state !== 'behind') {
        await idle();
        todo = await read('ux');
      }
      if (todo.state === 'failed') {
        throw new ViewError(todo.why, todo.log);
      }
      if (todo.state !== 'behind') {
        return { stories: fact.stories?.length ?? 0 };
      }
      const begun = d.now();
      d.capture(root, hiddenSpawn, tell, todo.stories, own);
      await idle(begun + CAPTURE_MS);
      const after = d.journeys(root, { own });
      const walked = own ? after.run?.status === 'done' : after.walk?.ok === true;
      if (!walked) {
        throw uxCause(root, own ? null : after.walk);
      }
      return { stories: todo.stories.length, failed: after.run?.failed ?? 0 };
    },
    async ui() {
      const again = await read('ui');
      if (again.state === 'failed') {
        throw new ViewError(again.why, again.log);
      }
      return {};
    },
    async map(fact, by) {
      try {
        await d.updateMap({ root, mode: 'update', dryRun: true, whole: true, by });
      } catch (error) {
        throw mapCause(error, d.mapRuns(root)[0]);
      }
      return { placed: fact.missing, gone: fact.gone };
    },
  };

  async function bring(name, by) {
    try {
      const did = await works[name](facts[name], by);
      mark(name, { state: 'done', did, endedAt: new Date(d.now()).toISOString() });
    } catch (error) {
      const { message, log } = error instanceof ViewError ? error : new ViewError('The update stopped.', error.message);
      mark(name, { state: 'failed', why: message, log, endedAt: new Date(d.now()).toISOString() });
    }
    facts = { ...facts, [name]: await read(name) };
    tell();
  }

  const stillBehind = (name) =>
    name === 'ux' && record.parts.ux.did?.failed > 0
      ? { why: 'Some screens could not be photographed.', log: logOf(root) }
      : { why: 'It ran to its end, and the view is still behind the code.', log: '' };

  const leftOf = (names) =>
    names.filter((name) => facts[name].state === 'behind' && record.parts[name].state === 'done');

  async function elsewhereEnds() {
    if (elsewhere()) {
      await d.pause(TICK_MS);
      await elsewhereEnds();
    }
  }

  async function rounds(by, auto) {
    await elsewhereEnds();
    for await (const round of loopWhile((n) => n < ROUNDS)) {
      await look({ force: true });
      const off = auto && !recaptureOn(configOf(root));
      const old = PARTS.filter((name) => ['behind', 'failed'].includes(facts[name].state));
      const due = old.filter((name) => !(off && name === 'ux'));
      skipped = due.length < old.length;
      if (due.length === 0) {
        starting = false;
        return;
      }
      const at = new Date(d.now()).toISOString();
      const from = head;
      const kept = round > 0 ? record.parts : {};
      const parts = Object.fromEntries(due.map((name) => [name, { state: 'running', startedAt: at }]));
      record = null;
      starting = false;
      save({ pid: process.pid, startedAt: at, endedAt: null, head, by, parts: { ...kept, ...parts } });
      tell();
      await Promise.all(due.map(async (name) => bring(name, by)));
      await look({ force: true });
      const left = leftOf(due);
      const failed = due.some((name) => record.parts[name].state === 'failed');
      if (left.length === 0 || failed || head === from || round === ROUNDS - 1) {
        for (const name of left) {
          mark(name, { state: 'failed', ...stillBehind(name) });
        }
        return;
      }
    }
  }

  function update({ by = {}, auto = false } = {}) {
    if (job && !auto) {
      return job.then(() => (skipped ? update({ by }) : null));
    }
    skipped = false;
    starting = !job && !auto;
    job ??= rounds(by, auto)
      .catch((error) => {
        console.error(`The views of the plans could not be updated: ${error.message}`);
      })
      .finally(() => {
        job = null;
        starting = false;
        if (record?.pid === process.pid && !record.endedAt) {
          save({ endedAt: new Date(d.now()).toISOString(), head });
        }
        tell();
      });
    return job;
  }

  function capturedNow() {
    if (d.now() - live.at > TICK_MS) {
      live = { at: d.now(), value: d.journeys(root, { own }) };
    }
    const { run, capture } = live.value;
    const bars = run?.bars ?? [];
    const shares = bars.map(({ done, total }) => (total > 0 ? Math.min(1, done / total) : 0));
    const share = bars.length > 0 ? shares.reduce((sum, one) => sum + one, 0) / bars.length : 0;
    return own
      ? { n: bars.filter(({ state }) => state === 'done').length, of: bars.length, name: capture?.story ?? null, share }
      : { n: Math.max(0, ...bars.map(({ done }) => done)), of: 0, name: null, share };
  }

  function mappedNow() {
    const [run, ...before] = d.mapRuns(root);
    const step = run?.status === 'running' ? run.steps.find((one) => one.state === 'running')?.id : null;
    const seconds = secondsOf(before.find((one) => ['review', 'accepted', 'discarded'].includes(one.status))) ?? MAP_S;
    const gone = run ? (d.now() - Date.parse(run.startedAt)) / 1000 : 0;
    const share = ['check', 'draw'].includes(step) ? 0.95 : Math.min(0.9, gone / seconds);
    return { step: step ?? 'read', seconds, share: run?.status === 'running' ? share : 0 };
  }

  function partNow(name, busy) {
    const fact = facts?.[name] ?? { state: 'checking' };
    const kept = recordNow()?.parts?.[name];
    const same = recordNow()?.head === head || Boolean(fact.draft);
    if (name === 'ux' && d.capturing(root)) {
      return { ...fact, state: 'running', now: capturedNow() };
    }
    if (starting && ['behind', 'failed'].includes(fact.state)) {
      return { ...fact, state: 'running', now: { share: 0 } };
    }
    if (busy && kept?.state === 'running') {
      return { ...fact, state: 'running', now: name === 'map' ? mappedNow() : { share: 0 } };
    }
    if (busy && kept?.state === 'done' && fact.state === 'ok') {
      return { ...fact, did: kept.did };
    }
    if (fact.state === 'ok') {
      return same && kept?.state === 'done' ? { ...fact, did: kept.did } : fact;
    }
    if (fact.state !== 'behind' || !same) {
      return fact;
    }
    if (kept?.state === 'failed') {
      return { ...fact, state: 'failed', why: kept.why, log: kept.log };
    }
    return kept?.state === 'running' ? { ...fact, state: 'stopped' } : fact;
  }

  function partsNow() {
    const busy = Boolean(job && record?.pid === process.pid && !record.endedAt) || elsewhere();
    return Object.fromEntries(PARTS.map((name) => [name, partNow(name, busy)]));
  }

  function shareOf(parts) {
    const kept = recordNow()?.parts ?? {};
    const mine = PARTS.filter((name) => kept[name] || parts[name].state === 'running');
    const all = mine.map((name) => {
      const part = parts[name];
      const share = part.state === 'running' ? (part.now?.share ?? 0) : 1;
      return [name === 'ui' ? 1 : spentOf(name, part), share];
    });
    const whole = all.reduce((sum, [seconds]) => sum + seconds, 0);
    return whole > 0 ? all.reduce((sum, [seconds, share]) => sum + seconds * share, 0) / whole : 0;
  }

  function now() {
    if (!facts && !looking) {
      return null;
    }
    const parts = partsNow();
    const state = stateOf(parts);
    const shown = Object.fromEntries(
      PARTS.map((name) => {
        const { stories, ...rest } = parts[name];
        return [name, stories ? { ...rest, behind: stories.length } : rest];
      }),
    );
    return { state, share: state === 'running' ? shareOf(parts) : 0, parts: shown };
  }

  return {
    look,
    update,
    now,
    peek() {
      if (!looking && d.now() - lookedAt > LOOK_MS) {
        void look().catch(() => null);
      }
      return now();
    },
    begin: (by) => look().then((state) => (state === 'behind' ? update({ by, auto: true }) : null)),
    onChange(fn) {
      heard.add(fn);
      return () => heard.delete(fn);
    },
  };
}

const all = new Map();

export function viewsOf(root) {
  const at = path.resolve(root);
  if (!all.has(at)) {
    all.set(at, makeViews({ root: at }));
  }
  return all.get(at);
}
