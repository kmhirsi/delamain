#!/usr/bin/env node
// The loading and response benchmark of the Web UI. It starts its own server on a free port of the repo `--root`
// and measures, in this order:
//   1. sources: each read of git and GitHub that the server makes, alone, and the build of one view model;
//   2. cold:    a new browser on each view: first byte, scripts, first stream message, first content, ready, settled;
//   3. idle:    on each view, what the stream costs the page while nothing is pressed;
//   4. warm:    a move from view to view in one open page;
//   5. clicks:  every control of each view and of each feature, and every control a press brings (`--max-clicks`
//               caps the presses of one sweep; 0, the default, is no cap), with every POST held for `--post-ms` and answered `{ ok: true, errors: [] }`, so no
//               action runs. A press that changes nothing on screen until the reply came is the "waits" kind;
//   6. chat:    a message in the orchestrator chat, with the same held POST;
//   7. frames:  on the canvas of the Codebase view, the time between two frames while the pointer hovers, drags
//               and zooms, at the fitted scale and zoomed in.
// With `--scene` the server runs on a repo made for the run in place of `--root`: `demo` is the small repo of the
// journeys, `large` a product of 2,520 files with a board of 12 features (`journeys/large.mjs`). `--cpu 4` slows
// the page four times, as a phone. A run on a scene also writes its numbers to `.claude/journeys/perf.json` of
// the repo `--root` (`perf.mjs`), where the Design view reads them.
// All the time a probe asks the server for a small static file every 100 ms: its slow answers are the times the
// server's event loop was blocked. The report is printed and written as JSON.
// Usage: node webui-bench.mjs [--root <dir>] [--out <file.json>] [--views map,inbox,...] [--skip sources,clicks,...]
//   [--idle-s 8] [--post-ms 1500] [--max-clicks 0] [--scene demo|large] [--cpu <rate>] [--json-only]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  closeAll,
  controls,
  framesStart,
  framesStop,
  inputNumbers,
  loadNumbers,
  markControl,
  pageState,
  paintOnce,
  probe,
  windowNumbers,
} from './webui-bench-probe.mjs';
import { perfOf, savePerf } from './perf.mjs';
import { writeRepo, writeScene } from '../../journeys/demo.mjs';
import { writeLarge } from '../../journeys/large.mjs';
import { fileCache } from '../../runner/interface-files.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';

const LAUNCHER = path.join(import.meta.dirname, '../..', 'webui.mjs');
const VIEWS = ['map', 'feature', 'inbox', 'plan', 'agents', 'insights', 'codebase', 'health', 'health/docs'];
const GPU = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const SETTLE_MAX_MS = 90e3;
const QUIET_MS = 1000;
const NAV_MS = 120e3;
const BEAT_MS = 30e3;

/**
 * Renews the heartbeat of each run of the scene at `root`: a scene writes it once, and a run with a heartbeat older
 * than two minutes is no longer live, so a long sweep would press a board with no live run. Returns their count.
 */
export function beat(root, now = new Date()) {
  const dir = path.join(root, '.claude', 'swarm');
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.alive')) : [];
  for (const name of files) {
    const file = path.join(dir, name);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), t: now.toISOString() }));
  }
  return files.length;
}

/** The scenes of `--scene`: each makes its repo in a new folder and gives the root to start the server on. */
const SCENES = {
  demo: (home) => {
    const root = writeRepo(home);
    writeScene(root, 'tour');
    return root;
  },
  large: (home) => writeLarge(home),
};
/** How the pages of this run are slowed: `cpu` is the rate of `--cpu`, 1 for the real speed. */
const slow = { cpu: 1 };

const round = (n) => (n === null || n === undefined ? null : Math.round(n));
const median = (list) => {
  const s = list.toSorted((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// --- 1. sources ---

async function timed(name, fn) {
  const start = performance.now();
  try {
    const value = await fn();
    const kb = value === undefined ? 0 : Math.round(JSON.stringify(value ?? null).length / 1024);
    return { name, ms: round(performance.now() - start), kb, value };
  } catch (error) {
    return { name, ms: round(performance.now() - start), error: String(error.message).slice(0, 160) };
  }
}

/** Each read of the live source alone, then all of them at once as the server starts them, then the view model. */
async function sources(root, parent) {
  const { dataSource } = await import('../model/webui-git.mjs');
  const { snapshot } = await import('../model/webui-model.mjs');
  const source = await dataSource(root);
  const names = ['worktrees', 'peers', 'stale', 'closed', 'branches', 'features', 'health', 'fetch'];
  const alone = [];
  for await (const name of names) {
    alone.push(await timed(name, () => source[name]()));
  }
  if (parent) {
    alone.push(await timed(`board ${parent}`, () => source.board(parent)));
  }
  const atOnce = await timed('all at once (server start)', () =>
    Promise.all(['worktrees', 'peers', 'stale', 'closed', 'branches', 'features'].map((n) => source[n]())),
  );
  const data = Object.fromEntries(alone.map((r) => [r.name, r.value]));
  const opts = {
    worktrees: data.worktrees ?? [],
    peers: data.peers ?? [],
    stale: data.stale ?? [],
    closed: new Set(data.closed ?? []),
    branches: data.branches ?? [],
    boards: data.features ?? [],
    health: data.health ?? null,
    board: parent ? (data[`board ${parent}`] ?? null) : null,
    // As the server: the run logs and ask files are kept from one snapshot to the next.
    cache: fileCache(),
  };
  const builds = [];
  let kb = 0;
  for (let i = 0; i < 5; i += 1) {
    const start = performance.now();
    const model = snapshot(root, new Date(), opts);
    builds.push(performance.now() - start);
    kb = Math.round(JSON.stringify(model).length / 1024);
  }
  source.close?.();
  const rows = [...alone, atOnce].map((r) => ({ name: r.name, ms: r.ms, kb: r.kb, error: r.error }));
  return { reads: rows, snapshot: { medianMs: round(median(builds)), maxMs: round(Math.max(...builds)), kb } };
}

// --- the server and the stall probe ---

/** Starts `webui.mjs` on a free port; resolves with its URL and the ms it took to listen. */
function startServer(root) {
  const start = performance.now();
  const child = spawn(process.execPath, [LAUNCHER, '--no-open', '--port', '0', '--root', root], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const log = [];
  return new Promise((resolve, reject) => {
    child.stderr.on('data', (d) => log.push(String(d)));
    child.stdout.on('data', (d) => {
      const url = /Web UI: (?<url>http\S+)/u.exec(String(d))?.groups.url;
      if (url) {
        resolve({ child, url, listenMs: round(performance.now() - start), log });
      }
    });
    child.on('exit', (code) => reject(new Error(`server exited ${code}: ${log.join('')}`)));
  });
}

/** The answer times of one phase of the stall probe. */
const summary = (list) => ({
  samples: list.length,
  p50: round(median(list.map((s) => s.ms))),
  p95: round(list.map((s) => s.ms).toSorted((a, b) => a - b)[Math.floor(list.length * 0.95)] ?? null),
  max: round(Math.max(0, ...list.map((s) => s.ms))),
  over200: list.filter((s) => s.ms > 200).length,
  over1000: list.filter((s) => s.ms > 1000).length,
});

/** Asks for a small static file every 100 ms; `stop` gives the answers and the stalls of each named phase. */
function stallProbe(url) {
  const samples = [];
  let phase = 'start';
  let on = true;
  const loop = async () => {
    for await (const _ of loopWhile(() => on)) {
      const start = performance.now();
      try {
        await (await fetch(`${url}v2/shell/router.mjs`)).text();
      } catch {
        // The server went away: the next sample says so by its time.
      }
      samples.push({ phase, ms: performance.now() - start });
      await sleep(100);
    }
  };
  const done = loop();
  return {
    phase: (name) => {
      phase = name;
    },
    stop: async () => {
      on = false;
      await done;
      const phases = [...new Set(samples.map((s) => s.phase))];
      return Object.fromEntries(phases.map((p) => [p, summary(samples.filter((s) => s.phase === p))]));
    },
  };
}

// --- the browser ---

async function newPage(browser, { holdPosts = 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // A blocked server can take more than Playwright's 30 s to send even the page.
  context.setDefaultNavigationTimeout(NAV_MS);
  await context.addInitScript(probe);
  if (holdPosts > 0) {
    await context.route('**/*', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback();
        return;
      }
      await sleep(holdPosts);
      await route
        .fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"errors":[]}' })
        .catch(() => {});
    });
  }
  const page = await context.newPage();
  if (slow.cpu > 1) {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: slow.cpu });
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.dismiss().catch(() => {}));
  return { context, page, errors };
}

/**
 * Waits until `#view` has content, the server said ready (or `noReady`), no fetch runs and `#view` did not change for
 * a second. Gives the time of the last change in `#view`, or null when it never got quiet.
 */
async function settle(page, from, { noReady = false, readyFrom = null } = {}) {
  const end = Date.now() + SETTLE_MAX_MS;
  for await (const _ of loopWhile(() => Date.now() < end)) {
    const s = await page.evaluate(pageState);
    const ready = noReady || (readyFrom === null ? s.ready !== null : s.readies.some((t) => t >= readyFrom));
    const quiet = s.lastView === null || s.now - s.lastView >= QUIET_MS;
    if (s.filled !== null && ready && s.pending.length === 0 && quiet) {
      return { settled: s.lastView === null ? null : round(Math.max(0, s.lastView - from)), timedOut: false };
    }
    await sleep(100);
  }
  const s = await page.evaluate(pageState);
  return { settled: null, timedOut: true, pending: s.pending, ready: s.ready !== null };
}

/** The parent of the feature to open: the one in the hash, else the first feature of the model. */
async function allParents(page) {
  return page.evaluate(() => {
    const model = window.benchState.model ? JSON.parse(window.benchState.model) : null;
    return (model?.features ?? []).map((f) => f.n).filter(Boolean);
  });
}

async function firstParent(page) {
  return page.evaluate(() => {
    const model = window.benchState.model ? JSON.parse(window.benchState.model) : null;
    return model?.webui?.parent ?? model?.features?.find((f) => f.n)?.n ?? null;
  });
}

const hashOf = (view, parent) => (view === 'feature' ? `feature/${parent}` : view);

// --- 2 and 3. cold loads and idle ---

async function cold(browser, url, view, parent, idleMs) {
  const { context, page, errors } = await newPage(browser);
  try {
    const opened = await page
      .goto(`${url}v2#${hashOf(view, parent)}`, { waitUntil: 'domcontentloaded' })
      .then(() => true)
      .catch(() => false);
    if (!opened) {
      return { view, timedOut: true, note: `the page did not load in ${NAV_MS / 1000} s`, errors };
    }
    const done = await settle(page, 0);
    const load = await page.evaluate(loadNumbers);
    const idleFrom = await page.evaluate(() => performance.now());
    await sleep(idleMs);
    const idle = await page.evaluate(windowNumbers, idleFrom);
    const kept = { ...load, ...done, fetches: load.fetches.filter((f) => f.ms === null || f.ms > 50) };
    return { view, ...roundAll(kept), idle, errors };
  } finally {
    await context.close();
  }
}

function roundAll(record) {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
}

// --- 4. warm moves ---

async function warm(browser, url, views, parent) {
  const { context, page } = await newPage(browser);
  const rows = [];
  try {
    await page.goto(`${url}v2#map`, { waitUntil: 'domcontentloaded' });
    await settle(page, 0);
    for await (const view of views) {
      const from = await page.evaluate(
        (h) => {
          const t = performance.now();
          location.hash = h;
          return t;
        },
        hashOf(view, parent),
      );
      const done = await settle(page, from, { readyFrom: from });
      const filled = await page.evaluate((t) => window.benchState.filled.find((f) => f >= t) ?? null, from);
      const readyAt = await page.evaluate((t) => window.benchState.readies.find((r) => r >= t) ?? null, from);
      const w = await page.evaluate(windowNumbers, from);
      rows.push({
        view,
        firstContent: round(filled === null ? null : filled - from),
        ready: round(readyAt === null ? null : readyAt - from),
        ...done,
        fetches: w.fetches,
        longtaskMs: w.longtaskMs,
      });
    }
  } finally {
    await context.close();
  }
  return rows;
}

// --- 5. clicks ---

/**
 * The first feedback of a press from the changes the page saw after it: `kind` is `dom`, `attribute`, `class`,
 * `hidden` or `hash` (the first change), `request only` (a request, no change) or `none`; `ms` is its time after
 * the click. A DOM change from the stream message that came after the click is not feedback.
 * `changes` is a list of `{ t, kind }` (page times), `clickAt`, `requestAt` and `sseAt` are page times or null.
 */
export function classifyClick(changes, { clickAt, requestAt = null, sseAt = null }) {
  const own = changes
    .filter((c) => c.t >= clickAt && !(c.kind === 'dom' && sseAt !== null && c.t >= sseAt))
    .toSorted((a, b) => a.t - b.t);
  if (own.length === 0) {
    return { kind: requestAt === null ? 'none' : 'request only', ms: null };
  }
  return { kind: own[0].kind, ms: own[0].t - clickAt };
}

/** The four target numbers of the report: snapshot median, stall p50, cold map ready, slowest other view ready. */
export function summarize(report) {
  const ready = (report.cold ?? []).map((c) => ({ view: c.view, ready: c.ready ?? null }));
  const others = ready.filter((c) => c.view !== 'map' && c.ready !== null);
  const slowest = others.toSorted((a, b) => b.ready - a.ready)[0];
  const p50s = Object.values(report.stalls ?? {})
    .map((s) => s.p50)
    .filter((n) => typeof n === 'number');
  return {
    snapshotMedianMs: report.sources?.snapshot?.medianMs ?? null,
    stallP50Ms: p50s.length ? Math.max(...p50s) : null,
    coldMapReadyMs: ready.find((c) => c.view === 'map')?.ready ?? null,
    slowestOtherReadyMs: slowest?.ready ?? null,
    slowestOtherView: slowest?.view ?? null,
  };
}

/** The kind of a press: how its first change on screen relates to the requests it started. */
function kindOf(n, postMs) {
  if (!n) {
    return 'no click seen';
  }
  if (n.firstMs === null) {
    return n.requests.length ? 'no change (request only)' : 'no change';
  }
  const ends = n.requests.map((r) => r.ms).filter((ms) => ms !== null);
  const waitedFor = ends.some((ms) => ms >= 250 && n.firstMs >= ms - 30);
  if (waitedFor) {
    return n.requests.some((r) => r.method === 'POST') && n.firstMs >= postMs - 30 ? 'WAITS FOR POST' : 'waits for GET';
  }
  if (n.firstMs <= 100) {
    return 'instant';
  }
  return n.firstMs <= 300 ? 'slow' : 'very slow';
}

async function back(page, hash) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.evaluate(closeAll).catch(() => {});
  const now = await page.evaluate(() => location.hash);
  if (now !== `#${hash}`) {
    await page.evaluate((h) => {
      location.hash = h;
    }, hash);
    await settle(page, 0, { noReady: true });
  }
}

/** Marks the control of `key` as the target of the next press, waiting up to `ms` for it to show. */
async function mark(page, key, ms = 0) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile(() => true)) {
    if (await page.evaluate(markControl, key)) {
      return true;
    }
    if (Date.now() >= end) {
      return false;
    }
    await sleep(100);
  }
  return false;
}

/** Brings control `c` on screen from the view as it opens: presses the controls of its path until it shows. */
async function reach(page, c, postMs) {
  if (await mark(page, c.key)) {
    return true;
  }
  for await (const opener of c.path) {
    if (!(await mark(page, opener, postMs + 1500))) {
      return false;
    }
    await page.click('[data-bench-target]', { timeout: 3000, noWaitAfter: true }).catch(() => {});
    if (await mark(page, c.key, 400)) {
      return true;
    }
  }
  return mark(page, c.key, postMs + 1500);
}

/**
 * Presses each control of view `hash`, and each control that a press brings (a dialog, a menu, the inspector of
 * a ticket), up to `max`. A control that a press brought is reached again through the presses that brought it.
 * `known` holds the controls of the sweeps before: the shell is pressed once, and so is a control that two
 * features share.
 */
async function clickSweep(browser, url, hash, { postMs, max, known }) {
  const { context, page, errors } = await newPage(browser, { holdPosts: postMs });
  const rows = [];
  const view = hash.split(/[/?]/u)[0];
  const home = hash.split('?')[0];
  let found = 0;
  try {
    await page.goto(`${url}v2#${hash}`, { waitUntil: 'domcontentloaded' });
    await settle(page, 0);
    const queue = [];
    const learn = async (via) => {
      // A press that left for another view brings the controls of that view: its own sweep presses them.
      const at = await page.evaluate(() => location.hash.slice(1).split('?')[0]);
      if (at !== home) {
        return;
      }
      for (const c of await page.evaluate(controls)) {
        const id = `${c.zone === 'shell' ? 'shell' : view}|${c.key}`;
        if (!known.has(id)) {
          known.add(id);
          found += 1;
          queue.push({ ...c, path: via ? [...via.path, via.key] : [] });
        }
      }
    };
    await learn(null);
    for await (const _ of loopWhile(() => queue.length > 0 && rows.length < max)) {
      const c = queue.shift();
      const row = { control: c.key.replace(/\|0$/u, ''), label: c.label, zone: c.zone, via: c.path.at(-1) ?? null };
      let reached = await reach(page, c, postMs);
      if (!reached) {
        // A press before may have left a state that the address does not hold: the view is opened anew, once.
        await page.reload({ waitUntil: 'domcontentloaded' });
        await settle(page, 0, { noReady: true });
        reached = await reach(page, c, postMs);
      }
      if (!reached) {
        rows.push({ ...row, kind: 'not reached', feedback: null, firstMs: null, requests: [], longtaskMs: 0 });
        await back(page, hash);
        continue;
      }
      const before = errors.length;
      const from = await page.evaluate(() => performance.now());
      const press = () => page.click('[data-bench-target]', { timeout: 2000, noWaitAfter: true });
      // A new draw between the mark and the press loses the mark: the control is marked and pressed again, once.
      const failed = await press()
        .catch(async () => {
          await mark(page, c.key, 500);
          await press();
        })
        .then(() => null)
        .catch((error) => String(error.message).split('\n').slice(0, 12).join(' / '));
      await sleep(postMs + 700);
      const raw = await page.evaluate(inputNumbers, from);
      const fb = raw ? classifyClick(raw.changes, raw) : null;
      const n = raw ? { ...raw, firstMs: fb.ms } : null;
      rows.push({
        ...row,
        failed,
        errors: errors.slice(before),
        kind: kindOf(n, postMs),
        feedback: fb?.kind ?? null,
        firstMs: round(n?.firstMs),
        requests: n?.requests.map((r) => `${r.method} ${r.url.split('?')[0]} ${round(r.ms) ?? '…'}ms`) ?? [],
        sseBefore: n?.sseBefore ?? false,
        longtaskMs: n?.longtaskMs ?? 0,
      });
      await learn(c);
      await back(page, hash);
    }
    return { hash, found, left: queue.length, rows, errors };
  } finally {
    await context.close();
  }
}

/** The presses of a sweep by kind: `{ instant: 40, 'WAITS FOR POST': 1 }`. */
export function kindsOf(rows) {
  const out = {};
  for (const r of rows) {
    out[r.kind] = (out[r.kind] ?? 0) + 1;
  }
  return out;
}

// --- 6. chat ---

/** Sends a message in the orchestrator chat of `parent`: when it shows, and when the busy state shows. */
async function chat(browser, url, parent, postMs) {
  const { context, page } = await newPage(browser, { holdPosts: postMs });
  try {
    await page.goto(`${url}v2#feature/${parent}?tab=orch`, { waitUntil: 'domcontentloaded' });
    await settle(page, 0);
    const box = page.locator('#inspector textarea, aside textarea').first();
    if (!(await box.isVisible().catch(() => false))) {
      return { skipped: 'no chat composer: chats are off, or the feature has no orchestrator' };
    }
    if (!(await box.isEnabled().catch(() => false))) {
      return { skipped: 'the chat composer is disabled: no orchestrator runs on this feature' };
    }
    const text = `bench ${Date.now()}`;
    await box.fill(text);
    const from = await page.evaluate(() => performance.now());
    await box.press('Enter');
    const shown = await page
      .waitForFunction((t) => document.body.textContent.includes(t), text, { timeout: postMs + 5000 })
      .then(() => page.evaluate(() => performance.now()))
      .catch(() => null);
    await sleep(postMs + 700);
    const n = await page.evaluate(inputNumbers, from);
    return {
      firstChangeMs: round(n?.firstMs),
      messageShownMs: shown === null ? null : round(shown - from),
      requests: n?.requests.map((r) => `${r.method} ${r.url.split('?')[0]} ${round(r.ms) ?? '…'}ms`) ?? [],
      kind: kindOf(n, postMs),
    };
  } finally {
    await context.close();
  }
}

// --- 7. frames ---

/** `n` to one decimal; null stays null. */
const tenth = (n) => (n === null ? null : Math.round(n * 10) / 10);
/** The numbers from 0 to `count` - 1: the turns of a loop that waits in each. */
const turns = (count) => Array.from({ length: count }, (_, n) => n);

/**
 * The frames of one gesture from the times between them (ms): how many, the median, the 95th percentile and the
 * longest, and how many took more than two frames of a 60 Hz screen (`over33`) or more than 100 ms.
 */
export function frameStats(deltas) {
  const sorted = deltas.toSorted((a, b) => a - b);
  const at = (share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? null;
  return {
    frames: sorted.length,
    p50: tenth(at(0.5)),
    p95: tenth(at(0.95)),
    max: tenth(sorted.at(-1) ?? null),
    over33: sorted.filter((ms) => ms > 33.4).length,
    over100: sorted.filter((ms) => ms > 100).length,
  };
}

const FRAME_MS = 16;
const MOVES = 40;
const WHEELS = 14;

/** Hovers, drags and zooms on the canvas of the Codebase view, at the fitted scale and zoomed in. */
async function frames(browser, url) {
  const { context, page, errors } = await newPage(browser);
  try {
    await page.goto(`${url}v2#codebase`, { waitUntil: 'domcontentloaded' });
    await settle(page, 0);
    const box = await page.locator('.cb-canvas').boundingBox();
    if (!box || box.width === 0) {
      return { skipped: 'the Codebase view shows no canvas at this size', errors };
    }
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    /** A sweep of the pointer over the middle of the canvas, from left to right and back. */
    const sweep = async () => {
      for await (const n of turns(MOVES + 1)) {
        const share = n <= MOVES / 2 ? n / (MOVES / 2) : 2 - n / (MOVES / 2);
        await page.mouse.move(box.x + box.width * (0.2 + 0.6 * share), mid.y + (n % 2) * 6);
        await sleep(FRAME_MS);
      }
    };
    const wheel = async (delta) => {
      await page.mouse.move(mid.x, mid.y);
      for await (const _ of turns(WHEELS)) {
        await page.mouse.wheel(0, delta);
        await sleep(FRAME_MS);
      }
    };
    const drag = async () => {
      await page.mouse.move(box.x + box.width * 0.2, mid.y);
      await page.mouse.down();
      await sweep();
      await page.mouse.up();
    };
    const rows = [];
    const gesture = async (name, act) => {
      const from = await page.evaluate(framesStart);
      await act();
      const deltas = await page.evaluate(framesStop);
      const paints = [];
      for await (const _ of turns(5)) {
        paints.push(await page.evaluate(paintOnce));
      }
      const { longtaskMs } = await page.evaluate(windowNumbers, from);
      const scale = await page.locator('.cb-scale').textContent();
      const paintMs = tenth(median(paints));
      rows.push({ gesture: name, scale, ...frameStats(deltas), paintMs, longtaskMs });
    };
    await gesture('hover, fitted', sweep);
    await gesture('drag, fitted', drag);
    await gesture('zoom in', () => wheel(-120));
    await gesture('hover, zoomed in', sweep);
    await gesture('drag, zoomed in', drag);
    await gesture('zoom out', () => wheel(120));
    return { rows, errors };
  } finally {
    await context.close();
  }
}

// --- the report ---

/** Prints one titled table. */
const log = (title, rows) => {
  console.log(`\n== ${title}`);
  console.table(rows);
};

function printReport(r) {
  if (r.sources) {
    log('sources: each read alone (ms)', r.sources.reads);
    console.log('view model build:', r.sources.snapshot);
  }
  console.log(`\nserver listened after ${r.listenMs} ms`);
  if (r.cold) {
    const cols = [
      'view',
      'ttfb',
      'domContentLoaded',
      'scripts',
      'lastScriptEnd',
      'firstSse',
      'firstSseKb',
      'firstFilled',
      'ready',
      'settled',
      'longtaskMs',
      'requests',
      'kb',
    ];
    log(
      'cold load per view (ms from navigation)',
      r.cold.map((c) => Object.fromEntries(cols.map((k) => [k, c[k]]))),
    );
    log(
      'slow fetches on cold load',
      r.cold.flatMap((c) => c.fetches.map((f) => ({ view: c.view, ...f, at: round(f.at), ms: round(f.ms) }))),
    );
    log(
      'idle cost per view',
      r.cold.map((c) => ({ view: c.view, ...c.idle, fetches: c.idle.fetches.length })),
    );
  }
  if (r.warm) {
    log(
      'warm move to each view (ms)',
      r.warm.map(({ fetches, ...w }) => ({ ...w, fetches: fetches.length })),
    );
  }
  if (r.clicks) {
    for (const sweep of r.clicks) {
      log(
        `clicks on #${sweep.hash}: ${sweep.rows.length} of ${sweep.found} pressed, ${JSON.stringify(kindsOf(sweep.rows))}; not instant`,
        sweep.rows
          .filter((c) => c.kind !== 'instant')
          .map((c) => ({
            control: c.control,
            zone: c.zone,
            via: c.via,
            kind: c.kind,
            feedback: c.feedback,
            firstMs: c.firstMs,
            requests: c.requests.join(', '),
            sseBefore: c.sseBefore,
            longtaskMs: c.longtaskMs,
          })),
      );
    }
  }
  if (r.chat) {
    console.log('\n== chat send:', r.chat);
  }
  if (r.frames?.rows) {
    log('frames on the Codebase canvas (ms between two frames)', r.frames.rows);
  } else if (r.frames) {
    console.log('\n== frames:', r.frames.skipped);
  }
  log('server event loop (static file answer, ms)', r.stalls);
}

function printSummary(s) {
  console.log('\n== summary (the four targets)');
  console.log(`snapshot median:           ${s.snapshotMedianMs ?? 'n/a'} ms`);
  console.log(`stall p50 (worst phase):   ${s.stallP50Ms ?? 'n/a'} ms`);
  console.log(`cold map ready:            ${s.coldMapReadyMs ?? 'n/a'} ms`);
  console.log(`slowest other view ready:  ${s.slowestOtherReadyMs ?? 'n/a'} ms (${s.slowestOtherView ?? 'n/a'})`);
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: process.cwd() },
      out: { type: 'string' },
      views: { type: 'string' },
      skip: { type: 'string', default: '' },
      parent: { type: 'string' },
      'json-only': { type: 'boolean', default: false },
      'idle-s': { type: 'string', default: '8' },
      'post-ms': { type: 'string', default: '1500' },
      'max-clicks': { type: 'string', default: '0' },
      scene: { type: 'string' },
      cpu: { type: 'string', default: '1' },
    },
  });
  if (values.scene && !SCENES[values.scene]) {
    throw new Error(`No scene "${values.scene}" (${Object.keys(SCENES).join(' or ')}).`);
  }
  slow.cpu = Number(values.cpu) || 1;
  const skip = new Set(values.skip.split(',').filter(Boolean));
  const home = values.scene ? mkdtempSync(path.join(tmpdir(), 'delamain-bench-')) : null;
  if (home) {
    console.log(`scene ${values.scene}…`);
    // A scene has recorded data: there is no git or GitHub read to time.
    skip.add('sources');
  }
  const root = home ? SCENES[values.scene](home) : path.resolve(values.root);
  const beats = home ? setInterval(() => beat(root), BEAT_MS) : null;
  const views = values.views ? values.views.split(',') : VIEWS;
  const postMs = Number(values['post-ms']);
  const branch = /^parent\/(?<n>\d+)/u.exec(await gitBranch(root))?.groups.n;
  let parent = Number(values.parent ?? branch) || null;
  let parents = [];
  const report = {
    root,
    scene: values.scene ?? null,
    cpu: slow.cpu,
    at: new Date().toISOString(),
    node: process.version,
  };
  if (!skip.has('sources')) {
    console.log('sources…');
    report.sources = await sources(root, parent);
  }
  const { chromium } = await import('playwright-core');
  const server = await startServer(root);
  report.listenMs = server.listenMs;
  const stalls = stallProbe(server.url);
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: GPU });
  try {
    if (!parent) {
      const { context, page } = await newPage(browser);
      await page.goto(`${server.url}v2#map`, { waitUntil: 'domcontentloaded' });
      await settle(page, 0);
      parent = await firstParent(page);
      parents = await allParents(page);
      await context.close();
    }
    if (!parents.includes(parent) && parent) {
      parents.unshift(parent);
    }
    report.parent = parent;
    const shown = views.filter((v) => v !== 'feature' || parent);
    if (!skip.has('cold')) {
      report.cold = [];
      for await (const view of shown) {
        console.log(`cold ${view}…`);
        stalls.phase(`cold ${view}`);
        report.cold.push(await cold(browser, server.url, view, parent, Number(values['idle-s']) * 1000));
      }
    }
    if (!skip.has('warm')) {
      console.log('warm…');
      stalls.phase('warm');
      report.warm = await warm(browser, server.url, shown, parent);
    }
    if (!skip.has('clicks')) {
      report.clicks = [];
      const max = Number(values['max-clicks']) || Infinity;
      const known = new Set();
      // The Feature view is swept on every feature: a feature at another stage has other controls.
      const hashes = shown.flatMap((v) => (v === 'feature' ? parents.map((n) => hashOf(v, n)) : [v]));
      for await (const hash of hashes) {
        console.log(`clicks ${hash}…`);
        stalls.phase(`clicks ${hash.split('/')[0]}`);
        const sweep = await clickSweep(browser, server.url, hash, { postMs, max, known });
        console.log(`  ${sweep.rows.length} of ${sweep.found} pressed: ${JSON.stringify(kindsOf(sweep.rows))}`);
        report.clicks.push(sweep);
      }
    }
    if (!skip.has('chat') && parent) {
      stalls.phase('chat');
      report.chat = await chat(browser, server.url, parent, postMs);
    }
    if (!skip.has('frames') && shown.includes('codebase')) {
      console.log('frames…');
      stalls.phase('frames');
      report.frames = await frames(browser, server.url);
    }
  } catch (error) {
    // A phase that throws must not lose the phases before it: the report is still printed and written.
    report.failed = String(error.stack ?? error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    report.stalls = await stalls.stop();
    server.child.kill();
    clearInterval(beats);
    if (home) {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
  report.summary = summarize(report);
  if (values.scene) {
    // The Design view of the repo shows the numbers of each scene.
    console.log(`for the Design view: ${savePerf(path.resolve(values.root), perfOf(report, postMs))}`);
  }
  const out = values.out ?? path.join(tmpdir(), `webui-bench-${report.at.replaceAll(/[:.]/gu, '-')}.json`);
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  if (values['json-only']) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printReport(report);
    printSummary(report.summary);
    console.log(`\nwrote ${out}`);
  }
  if (report.failed) {
    console.error(`\nA phase failed; the report holds what ran before it:\n${report.failed}`);
  }
}

async function gitBranch(root) {
  const { git } = await import('../model/webui-git.mjs');
  return (await git(root, 'branch', '--show-current').catch(() => '')).trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await main(process.argv.slice(2));
}
