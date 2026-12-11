#!/usr/bin/env node
// The loading and response benchmark of the Web UI. It starts its own server on a free port of the repo `--root`
// and measures, in this order:
//   1. sources: each read of git and GitHub that the server makes, alone, and the build of one view model;
//   2. cold:    a new browser on each view: first byte, scripts, first stream message, first content, ready, settled;
//   3. idle:    on each view, what the stream costs the page while nothing is pressed;
//   4. warm:    a move from view to view in one open page;
//   5. clicks:  each control of each view, with every POST held for `--post-ms` and answered `{ ok: true }`, so no
//               action runs. A press that changes nothing on screen until the reply came is the "waits" kind;
//   6. chat:    a message in the orchestrator chat, with the same held POST.
// All the time a probe asks the server for a small static file every 100 ms: its slow answers are the times the
// server's event loop was blocked. The report is printed and written as JSON.
// Usage: node webui-bench.mjs [--root <dir>] [--out <file.json>] [--views map,inbox,...] [--skip sources,clicks,...]
//   [--idle-s 8] [--post-ms 1500] [--max-clicks 30] [--json-only]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  closeAll,
  controls,
  inputNumbers,
  loadNumbers,
  markControl,
  pageState,
  probe,
  windowNumbers,
} from './webui-bench-probe.mjs';
import { fileCache } from '../../runner/run-files/file-cache.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const LAUNCHER = path.join(import.meta.dirname, '../..', 'webui.mjs');
const VIEWS = ['map', 'feature', 'inbox', 'plan', 'agents', 'insights', 'codebase', 'health', 'health/docs'];
const GPU = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const SETTLE_MAX_MS = 90e3;
const QUIET_MS = 1000;
const NAV_MS = 120e3;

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
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }).catch(() => {});
    });
  }
  const page = await context.newPage();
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

/** Presses each control of view `hash`, and each control that a press brings, up to `max`. */
async function clickSweep(browser, url, hash, { postMs, max }) {
  const { context, page, errors } = await newPage(browser, { holdPosts: postMs });
  const rows = [];
  try {
    await page.goto(`${url}v2#${hash}`, { waitUntil: 'domcontentloaded' });
    await settle(page, 0);
    const queue = [];
    const known = new Set();
    const learn = async () => {
      for (const c of await page.evaluate(controls)) {
        if (!known.has(c.key)) {
          known.add(c.key);
          queue.push(c);
        }
      }
    };
    await learn();
    for await (const _ of loopWhile(() => queue.length > 0 && rows.length < max)) {
      const c = queue.shift();
      if (!(await page.evaluate(markControl, c.key))) {
        continue;
      }
      const from = await page.evaluate(() => performance.now());
      await page.click('[data-bench-target]', { timeout: 3000, noWaitAfter: true }).catch(() => {});
      await sleep(postMs + 700);
      const raw = await page.evaluate(inputNumbers, from);
      const fb = raw ? classifyClick(raw.changes, raw) : null;
      const n = raw ? { ...raw, firstMs: fb.ms } : null;
      rows.push({
        control: c.key.replace(/\|0$/u, ''),
        zone: c.zone,
        kind: kindOf(n, postMs),
        feedback: fb?.kind ?? null,
        firstMs: round(n?.firstMs),
        requests: n?.requests.map((r) => `${r.method} ${r.url.split('?')[0]} ${round(r.ms) ?? '…'}ms`) ?? [],
        sseBefore: n?.sseBefore ?? false,
        longtaskMs: n?.longtaskMs ?? 0,
      });
      await learn();
      await back(page, hash);
    }
  } finally {
    await context.close();
  }
  return { hash, rows, errors };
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
        `clicks on #${sweep.hash}`,
        sweep.rows.map((c) => ({
          control: c.control,
          zone: c.zone,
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
      'max-clicks': { type: 'string', default: '30' },
    },
  });
  const root = path.resolve(values.root);
  const skip = new Set(values.skip.split(',').filter(Boolean));
  const views = values.views ? values.views.split(',') : VIEWS;
  const postMs = Number(values['post-ms']);
  const branch = /^parent\/(?<n>\d+)/u.exec(await gitBranch(root))?.groups.n;
  let parent = Number(values.parent ?? branch) || null;
  const report = { root, at: new Date().toISOString(), node: process.version };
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
      await context.close();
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
      for await (const view of shown) {
        console.log(`clicks ${view}…`);
        stalls.phase(`clicks ${view}`);
        const max = Number(values['max-clicks']);
        report.clicks.push(await clickSweep(browser, server.url, hashOf(view, parent), { postMs, max }));
      }
    }
    if (!skip.has('chat') && parent) {
      stalls.phase('chat');
      report.chat = await chat(browser, server.url, parent, postMs);
    }
  } catch (error) {
    // A phase that throws must not lose the phases before it: the report is still printed and written.
    report.failed = String(error.stack ?? error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    report.stalls = await stalls.stop();
    server.child.kill();
  }
  report.summary = summarize(report);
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
