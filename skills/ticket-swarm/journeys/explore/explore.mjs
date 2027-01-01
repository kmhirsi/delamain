#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { ignoreOwnFiles } from '../../runner/run-files/own-files.mjs';
import { divergenceWords } from '../diverge.mjs';
import { TARGETS, VARIANTS, folderOf } from '../targets.mjs';
import { mapsOf, reportOf, stampOf, walkOf } from './build.mjs';
import { appsOf } from './detect.mjs';
import { noAppStep, setupStep, startStep } from './next-step.mjs';
import { measure } from './drawn.mjs';
import { budgetOf, depthOf, routesOf } from './routes.mjs';

const HELP = `delamain journeys --repo <dir>: walk the app in another repo and keep its places as frames
  --repo <dir>   the repo to walk (default: the current folder)
  --app <dir>    the app folder, when the repo has more than one
  --url <url>    walk the app that already runs at this address of this computer, and start nothing
                 it presses no control and opens no page whose words could change data; a page that saves
                 when it is only opened would still save
  --reads <path> a POST or a web socket to this path only reads: let it through (more than once); end it
                 with /* for every path below it
  --slow <n>     allow n times the usual time (default 1)`;

export const DANGER =
  /\b(?:delete|remove|reset|clear|wipe|erase|destroy|drop|discard|uninstall|log ?(?:out|off)|sign ?(?:out|off)|pay|buy|purchase|checkout|refund|transfer|send|publish|deploy|archive|ban|revoke|unsubscribe|stop|cancel|disable|deactivate|suspend|terminate|kill|restart|reboot|shut ?down|approve|reject|decline|merge|revert|roll ?back|restore)\b/iu;
export const SEEDS = { email: 'ada@example.com', password: 'Delamain-test-1', text: 'Ada', number: '1' };
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const QUALITY = 72;
const RUNNING_MS = 30_000;
const WARM_MS = 90_000;
const LINGER_MS = 3000;
const LINGER_STEP_MS = 100;
const STEADY_MS = 900;
const STEADY_STEP_MS = 150;
const STEADY_LIMIT_MS = 6000;
const PROBE_SHARE = 0.25;
const WAITED = new Set(['document', 'script', 'stylesheet', 'fetch', 'xhr']);
const REQUEST_MS = 3000;
const REFUSAL_MS = 2500;
const CLICK_LIMIT_MS = 20_000;
const NO_OTHER_HOST = [
  '--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]',
];
const UNSAFE_HERE = 'could change data, and this app was already running';
const NOWHERE = Symbol('nowhere');
const pending = new WeakMap();
const loading = (page) => [...(pending.get(page)?.values() ?? [])].some((at) => Date.now() - at < REQUEST_MS);
const PAGE = path.join(import.meta.dirname, 'page.js');

export function runningApp(text, dir = '.') {
  let url;
  try {
    url = new URL(/^\w+:\/\//u.test(text) ? text : `http://${text}`);
  } catch {
    return { error: `${text} is not an address. Give one such as http://localhost:3000.` };
  }
  if (!LOCAL.has(url.hostname) || !/^https?:$/u.test(url.protocol)) {
    return { error: `The walk presses buttons, so it only walks an app on this computer, not ${url.host}.` };
  }
  return {
    app: { dir, kind: 'running', framework: 'running', name: url.host, missing: null },
    base: `${url.origin}${url.pathname.replace(/\/+$/u, '')}`,
  };
}

export function readsOf(paths) {
  const bad = paths.find((one) => !/^\/[^*]*[^*/][^*]*(?:\/\*)?$/u.test(one));
  return bad === undefined
    ? { reads: paths }
    : { error: `--reads takes one path, such as /api/query or /api/query/*, not "${bad}".` };
}

export const reading = (reads, pathname) =>
  reads.some((one) => (one.endsWith('/*') ? pathname.startsWith(one.slice(0, -1)) : pathname === one));

export const browserOf = (chromium, chrome = process.env.CHROME_PATH) =>
  chromium.launch({
    headless: true,
    args: NO_OTHER_HOST,
    ...(chrome ? { executablePath: chrome } : { channel: 'chrome' }),
  });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = netServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function taken(port) {
  return new Promise((resolve) => {
    const server = netServer();
    server.once('error', () => resolve(true));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)));
  });
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function serveStatic(dir, port) {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.resolve(dir, `.${rel}`);
    if (path.relative(dir, file).startsWith('..')) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      file = path.join(file, 'index.html');
    }
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => resolve({ stop: () => server.close(), log: () => '' })),
  );
}

const quote = (arg) => (/[\s"]/u.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg);

export const lockFlags = (log) => (/Pass --bypass-lock\b/u.test(log) ? ['--bypass-lock'] : null);

export function startApp(root, app, port, more = []) {
  if (app.kind === 'static') {
    return serveStatic(path.resolve(root, app.dir), port);
  }
  const { file, args: own, env } = app.command(String(port));
  const args = [...own, ...more];
  const shell = process.platform === 'win32' && /\.cmd$/iu.test(file);
  const child = spawn(shell ? quote(file) : file, shell ? args.map(quote) : args, {
    cwd: path.resolve(root, app.dir),
    env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0', ...env },
    shell,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  const keep = (data) => {
    log = (log + data).slice(-6000);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exited = null;
  child.on('exit', (code) => {
    exited = code ?? 'signal';
  });
  child.on('error', (error) => {
    exited = String(error.message);
  });
  const signal = (name) => {
    try {
      return process.kill(-child.pid, name);
    } catch {
      return false;
    }
  };
  const letGo = () => {
    child.stdout.destroy();
    child.stderr.destroy();
  };
  const linger = (end) => {
    if (signal(0) && Date.now() < end) {
      setTimeout(linger, LINGER_STEP_MS, end);
      return;
    }
    signal('SIGKILL');
    letGo();
  };
  let stopping = false;
  const stop = () => {
    if (stopping || !child.pid) {
      return;
    }
    stopping = true;
    if (process.platform !== 'win32') {
      signal('SIGTERM');
      linger(Date.now() + LINGER_MS);
      return;
    }
    if (exited === null) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    }
    letGo();
  };
  return { stop, log: () => log, exited: () => exited };
}

async function answers(base, ms = 3000) {
  try {
    const response = await fetch(`${base}/`, { redirect: 'manual', signal: AbortSignal.timeout(ms) });
    return response.status < 500 ? base : null;
  } catch {
    return null;
  }
}

async function upAt(port, server, seconds) {
  const hosts = ['127.0.0.1', 'localhost'];
  const end = Date.now() + seconds * 1000;
  for await (const _ of loopWhile(() => Date.now() < end)) {
    if (server.exited?.() != null) {
      return null;
    }
    for await (const host of hosts) {
      const base = await answers(`http://${host}:${port}`);
      if (base) {
        return base;
      }
    }
    await wait(500);
  }
  return null;
}

async function forget() {
  localStorage.clear();
  sessionStorage.clear();
  const names = ((await indexedDB.databases?.()) ?? []).map((one) => one.name).filter(Boolean);
  await Promise.all(
    names.map(
      (name) =>
        new Promise((done) => {
          const request = indexedDB.deleteDatabase(name);
          for (const kind of ['success', 'error', 'blocked']) {
            request.addEventListener(kind, done);
          }
          setTimeout(done, 1000);
        }),
    ),
  );
}

export class Walker {
  constructor({ browser, base, report, budget, reads = [], running = false }) {
    Object.assign(this, { browser, base, report, budget, reads, running });
    this.muted = new Set();
  }

  only(url) {
    return url.host === new URL(this.base).host && reading(this.reads, url.pathname);
  }

  socket(ws) {
    const url = new URL(ws.url());
    if (!LOCAL.has(url.hostname)) {
      this.report.blocked.add(url.hostname);
      return ws.close();
    }
    ws.connectToServer();
    if (this.running && !this.only(url)) {
      ws.onMessage(() => {
        if (!this.muted.has(url.pathname)) {
          this.muted.add(url.pathname);
          this.report.held += 1;
          this.report.sockets.add(url.pathname);
        }
      });
    }
    return null;
  }

  async open(variant) {
    const target = TARGETS.find((one) => one.id === variant.target);
    const { width, height, deviceScaleFactor = 1, isMobile = false, hasTouch = false } = target.viewport;
    const context = await this.browser.newContext({
      viewport: { width, height },
      deviceScaleFactor,
      isMobile,
      hasTouch,
      colorScheme: variant.scheme,
      serviceWorkers: 'block',
    });
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === 'data:' || url.protocol === 'blob:') {
        return route.continue();
      }
      if (!LOCAL.has(url.hostname)) {
        this.report.blocked.add(url.hostname);
        return route.abort();
      }
      if (!SAFE.has(request.method()) && !(request.method() === 'POST' && this.only(url))) {
        this.report.held += 1;
        return route.abort();
      }
      return route.continue();
    });
    await context.routeWebSocket(/^/u, (ws) => this.socket(ws));
    await context.addInitScript({ path: PAGE });
    const page = await context.newPage();
    const open = new Map();
    pending.set(page, open);
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.redirectedFrom() && !LOCAL.has(url.hostname)) {
        this.report.blocked.add(url.hostname);
      }
      return WAITED.has(request.resourceType()) && open.set(request, Date.now());
    });
    page.on('requestfinished', (request) => open.delete(request));
    page.on('requestfailed', (request) => open.delete(request));
    page.on('pageerror', (error) => this.report.errors.add(String(error.message).slice(0, 200)));
    page.on('dialog', (dialog) =>
      (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {}),
    );
    page.on('popup', (popup) => popup.close().catch(() => {}));
    return { context, page, size: { width, height } };
  }

  async settle(page) {
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
    await wait(350);
  }

  async steady(page) {
    const end = Date.now() + STEADY_LIMIT_MS;
    let last = null;
    let since = Date.now();
    for await (const _ of loopWhile(() => Date.now() < end && Date.now() - since < STEADY_MS)) {
      const face = await this.face(page).catch(() => null);
      if (face === null || face !== last || loading(page)) {
        last = face;
        since = Date.now();
      }
      await wait(STEADY_STEP_MS);
    }
  }

  face(page) {
    return page.evaluate(() => window.delamainExplore.face());
  }

  look(page) {
    return page.evaluate(({ source, limit }) => window.delamainExplore.look(source, limit), {
      source: DANGER.source,
      limit: this.budget.controls,
    });
  }

  async pressed(page, step) {
    const seen = await this.look(page);
    const control =
      seen.controls.find((one) => one.tag === step.tag && one.label === step.label && one.nth === step.nth) ??
      seen.controls.find((one) => one.tag === step.tag && one.label === step.label);
    const lost = (kind) => ({ lost: { kind, label: step.label, tag: step.tag } });
    if (!control) {
      return lost('missing');
    }
    const handle = await page.evaluateHandle(
      ({ source, pick, seeds }) => window.delamainExplore.pick(source, pick, seeds),
      { source: DANGER.source, pick: control, seeds: SEEDS },
    );
    const element = handle.asElement();
    if (!element) {
      return lost('missing');
    }
    try {
      if (!(await element.evaluate((el, ms) => window.delamainExplore.takes(el, ms), REFUSAL_MS))) {
        return lost('blocked');
      }
      await element.click({ timeout: CLICK_LIMIT_MS });
    } catch {
      return lost('blocked');
    }
    await this.settle(page);
    return { box: control.box };
  }

  async press(page, step) {
    return (await this.pressed(page, step)).box ?? null;
  }

  async fresh(page) {
    await page
      .context()
      .clearCookies()
      .catch(() => {});
    if (!page.url().startsWith(this.base)) {
      return;
    }
    await page.evaluate(forget).catch(() => {});
  }

  async warm(ms = WARM_MS) {
    const { context, page } = await this.open(VARIANTS[0]);
    try {
      await page.goto(this.base, { timeout: ms });
      return true;
    } catch {
      return false;
    } finally {
      await context.close();
    }
  }

  async reach(page, walk) {
    await this.fresh(page);
    const at = walk.route.startsWith('#') ? `${this.base}/${walk.route}` : `${this.base}${walk.route}`;
    const response = await page.goto(at, { timeout: 20_000 }).catch(() => NOWHERE);
    if (response === NOWHERE) {
      await page.waitForURL(/^chrome-error:/u, { timeout: 1000 }).catch(() => {});
      await page.goto('about:blank').catch(() => {});
      return { ok: false };
    }
    const status = response?.status() ?? null;
    await this.settle(page);
    await this.steady(page);
    let box = null;
    for await (const step of walk.presses) {
      const got = await this.pressed(page, step);
      if (!got.box) {
        return { ok: false, lost: got.lost };
      }
      box = got.box;
    }
    return { ok: true, box, status };
  }
}

export function openedBy(after, here, label) {
  const before = [...here.state.popups];
  const opened = after.state.popups.find((one) => {
    const at = before.indexOf(one);
    return at < 0 || !before.splice(at, 1);
  });
  return after.state.dialog || opened === undefined
    ? after
    : { ...after, state: { ...after.state, dialog: opened.length > label.length ? label : opened || label } };
}

const boxesOf = (controls) => controls.map(({ box, label }) => ({ box, label }));

async function shoot(page, file) {
  mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY });
}

const gone = ({ ok, status }, route) => !ok || (status >= 400 && route !== '/');
const keyOf = (control) => `${control.tag}|${control.label}|${control.nth}`;

const madeOf = ({ fp, controls }) => JSON.stringify([{ ...JSON.parse(fp), heads: null }, controls.map(keyOf)]);

export const samePlace = (look, place) => look.fp === place.fp || madeOf(look) === madeOf(place);

export async function rootsOf({ walker, page, routes, until }) {
  const faces = new Set();
  const roots = [];
  for await (const route of ['/', ...routes]) {
    if (roots.length > 0 && Date.now() > until) {
      roots.push(route);
      continue;
    }
    if (gone(await walker.reach(page, { route, presses: [] }), route)) {
      continue;
    }
    const face = await walker.face(page);
    if (!faces.has(face)) {
      faces.add(face);
      roots.push(route);
    }
  }
  return roots;
}

export async function explore({ walker, out, routes, budget, deadline, say }) {
  const variant = VARIANTS[0];
  const { context, page, size } = await walker.open(variant);
  const states = [];
  const byFp = new Map();
  const dangerous = [];
  const skipped = new Map();
  let presses = 0;
  say(`  [${variant.key}] up to ${budget.states} places`);
  const arrive = async (walk, place) => {
    for await (const _ of ['first', 'again']) {
      const look = (await walker.reach(page, walk)).ok ? await walker.look(page) : null;
      if (look && samePlace(look, place)) {
        return look;
      }
    }
    return null;
  };
  const add = async (look, walk, parent, root, via) => {
    const index = states.length;
    const state = { index, ...look.state, fp: look.fp, parent, root, via, walk, controls: look.controls };
    states.push(state);
    byFp.set(look.fp, index);
    state.file = path.join('explore', `${String(index).padStart(3, '0')}.jpg`);
    await shoot(page, path.join(out, state.file));
    state.drawn = await measure(page, size);
    say(`${variant.key}: ${state.dialog || state.heading || state.title || state.route}`);
    say(`  [${variant.key}] kept ${state.file.split(path.sep).join('/')}`);
    return state;
  };
  try {
    const until = Date.now() + (deadline - Date.now()) * PROBE_SHARE;
    const safe = routes.filter((route) => !walker.running || !DANGER.test(route.replace(/[_/]+/gu, ' ')));
    for (const route of routes) {
      if (!safe.includes(route)) {
        skipped.set(route, UNSAFE_HERE);
      }
    }
    const roots = await rootsOf({ walker, page, routes: safe, until });
    const depth = depthOf(roots.length);
    const perRoot = Math.max(budget.perRoot, Math.floor(budget.states / Math.max(1, roots.length)));
    for await (const root of roots) {
      if (states.length >= budget.states || Date.now() > deadline) {
        skipped.set(root, 'a page the walk had no room for');
        continue;
      }
      const start = { route: root, presses: [] };
      if (gone(await walker.reach(page, start), root)) {
        continue;
      }
      const first = await walker.look(page);
      if (byFp.has(first.fp)) {
        continue;
      }
      await add(first, start, null, root, null);
      const queue = [{ walk: start, from: states.length - 1 }];
      let made = 1;
      const pressed = new Set();
      const more = () => queue.length > 0 && made < perRoot && states.length < budget.states && Date.now() < deadline;
      for await (const _ of loopWhile(more)) {
        const { walk, from } = queue.shift();
        const here = await arrive(walk, states[from]);
        if (!here) {
          continue;
        }
        for await (const control of here.controls) {
          if (made >= perRoot || states.length >= budget.states || Date.now() > deadline) {
            break;
          }
          const key = keyOf(control);
          if (control.external) {
            skipped.set(control.label, 'leaves the app');
            continue;
          }
          if (control.danger && walker.running) {
            skipped.set(control.label, UNSAFE_HERE);
            continue;
          }
          if (control.danger) {
            dangerous.push({ walk, control, from, root });
            continue;
          }
          if (pressed.has(key) || !control.label) {
            continue;
          }
          pressed.add(key);
          presses += 1;
          const step = { tag: control.tag, label: control.label, nth: control.nth };
          const box = await walker.press(page, step);
          if (!box) {
            continue;
          }
          const after = openedBy(await walker.look(page), here, control.label);
          if (after.fp !== here.fp && !byFp.has(after.fp)) {
            const next = { route: walk.route, presses: [...walk.presses, step] };
            await add(after, next, from, root, { ...step, box });
            made += 1;
            if (next.presses.length < depth) {
              queue.push({ walk: next, from: states.length - 1 });
            }
          }
          if (after.fp !== here.fp && !(await arrive(walk, states[from]))) {
            for (const one of here.controls.filter((each) => each.label && !each.danger && !each.external)) {
              if (!pressed.has(keyOf(one))) {
                skipped.set(one.label, 'the way back to its page led elsewhere');
              }
            }
            break;
          }
        }
      }
    }
  } finally {
    await context.close();
  }
  const seenDanger = new Set();
  for await (const { walk, control, from, root } of dangerous) {
    const key = `${control.tag}|${control.label}`;
    if (seenDanger.has(key)) {
      continue;
    }
    seenDanger.add(key);
    if (seenDanger.size > budget.danger || states.length >= budget.states || Date.now() > deadline) {
      skipped.set(control.label, 'could change data, and the walk ran out of room');
      continue;
    }
    const fresh = await walker.open(variant);
    try {
      const there = (await walker.reach(fresh.page, walk)).ok ? await walker.look(fresh.page) : null;
      if (!there || !samePlace(there, states[from])) {
        skipped.set(control.label, 'the way back to its page led elsewhere');
        continue;
      }
      const step = { tag: control.tag, label: control.label, nth: control.nth };
      presses += 1;
      const box = await walker.press(fresh.page, step);
      const after = box ? await walker.look(fresh.page) : null;
      if (after && !byFp.has(after.fp)) {
        const index = states.length;
        const state = {
          index,
          ...after.state,
          fp: after.fp,
          parent: from,
          root,
          via: { ...step, box },
          walk: { route: walk.route, presses: [...walk.presses, step] },
          controls: after.controls,
        };
        state.file = path.join('explore', `${String(index).padStart(3, '0')}.jpg`);
        states.push(state);
        byFp.set(after.fp, index);
        await shoot(fresh.page, path.join(out, state.file));
        state.drawn = await measure(fresh.page, fresh.size);
        say(`${variant.key}: ${state.dialog || state.heading || state.route}`);
        say(`  [${variant.key}] kept ${state.file.split(path.sep).join('/')}`);
      }
    } finally {
      await fresh.context.close();
    }
  }
  return { states, size, presses, skipped };
}

export async function replay({ walker, out, walk, variant, deadline, say }) {
  const { context, page, size } = await walker.open(variant);
  const seen = new Map();
  const lost = new Map();
  say(`  [${variant.key}] ${walk.places.length} places`);
  try {
    for await (const place of walk.places) {
      if (Date.now() > deadline) {
        place.why = 'The walk ran out of time before this place.';
        break;
      }
      const reached = await walker.reach(page, place.state.walk);
      if (!reached.ok) {
        if (reached.lost) {
          lost.set(place.id, reached.lost);
          say(`  [${variant.key}] ${place.name}: diverged, ${divergenceWords(reached.lost)}`);
        }
        continue;
      }
      const look = await walker.look(page);
      const file = path.join(folderOf(variant.key), 'explore', path.basename(place.state.file));
      await shoot(page, path.join(out, file));
      seen.set(place.id, {
        shot: file.split(path.sep).join('/'),
        via: place.state.via ? { box: reached.box } : null,
        controls: boxesOf(look.controls),
        drawn: await measure(page, size),
      });
      say(`${variant.key}: ${place.name}`);
      say(`  [${variant.key}] kept ${file.split(path.sep).join('/')}`);
    }
  } finally {
    await context.close();
  }
  return { seen, lost, size };
}

function commitOf(root) {
  const git = (...args) => {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  return { commit: git('rev-parse', 'HEAD'), prefix: git('rev-parse', '--show-prefix') ?? '' };
}

function write(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value, null, 1)}\n`);
}

export async function main(argv, say = console.log) {
  const { values } = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean', short: 'h' },
      repo: { type: 'string' },
      app: { type: 'string' },
      slow: { type: 'string' },
      url: { type: 'string' },
      reads: { type: 'string', multiple: true, default: [] },
    },
  });
  if (values.help) {
    say(HELP);
    return null;
  }
  const root = path.resolve(values.repo ?? process.cwd());
  const out = path.join(root, '.claude', 'journeys');
  const t0 = Date.now();
  const report = {
    ok: false,
    at: new Date().toISOString(),
    app: null,
    url: null,
    reason: null,
    held: 0,
    sockets: new Set(),
    blocked: new Set(),
    errors: new Set(),
  };
  const finish = (extra = {}) => {
    const done = {
      ...report,
      ...extra,
      sockets: [...report.sockets],
      blocked: [...report.blocked],
      errors: [...report.errors].slice(0, 20),
      seconds: Math.round((Date.now() - t0) / 1000),
    };
    write(path.join(out, 'explore.json'), done);
    return done;
  };
  ignoreOwnFiles(root);
  const { reads, error: unreadable } = readsOf(values.reads);
  if (unreadable) {
    say(`explore: ${unreadable}`);
    return finish({ reason: unreadable });
  }
  const running = values.url ? runningApp(values.url, values.app) : null;
  if (running?.error) {
    say(`explore: ${running.error}`);
    return finish({ reason: running.error });
  }
  const apps = running ? [running.app] : appsOf(root);
  const app =
    values.app && !running ? apps.find((one) => path.normalize(one.dir) === path.normalize(values.app)) : apps[0];
  if (!app) {
    say('explore: no app found');
    const step = values.app ? { kind: null, reason: `No app in ${values.app}.`, next: null } : await noAppStep(root);
    return finish({ ...step, apps: apps.map((one) => one.dir) });
  }
  report.app = { dir: app.dir, framework: app.framework, name: app.name };
  if (app.missing) {
    say(`explore: ${app.missing}`);
    return finish({ reason: app.missing, next: setupStep(root, app) });
  }
  const { routes, files } = routesOf(path.resolve(root, app.dir));
  const budget = budgetOf({ routes: routes.length, files, slow: Number(values.slow ?? 1) || 1 });
  report.routes = routes;
  report.budget = budget;
  const port = running ? null : (app.fixedPort ?? (await freePort()));
  if (app.fixedPort && (await taken(port))) {
    return finish({
      reason: `The app always uses port ${port}, and another program has it. Stop that program and walk again.`,
    });
  }
  say(
    running
      ? `explore: walking the app that runs at ${running.base}`
      : `explore: starting the ${app.framework} app in ${app.dir} on port ${port}`,
  );
  let server = running ? { stop() {}, log: () => '' } : await startApp(root, app, port);
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    server.stop();
    return finish({
      reason:
        'Delamain misses its package `playwright-core`: install Delamain again (npm install -g @kmhirsi/delamain).',
    });
  }
  try {
    const seconds = 120 * (Number(values.slow ?? 1) || 1);
    let base = running ? await answers(running.base, RUNNING_MS) : await upAt(port, server, seconds);
    if (running && !base) {
      return finish({ reason: `Nothing answers at ${running.base}. Start the app, then walk again.` });
    }
    const more = base ? null : lockFlags(server.log());
    if (more) {
      say('explore: another dev server of this app holds its lock; starting a second one beside it');
      server.stop();
      server = await startApp(root, app, port, more);
      base = await upAt(port, server, seconds);
    }
    if (!base) {
      const log = server.log().slice(-3000);
      const { cause, next } = startStep(root, app, log);
      return finish({
        reason: [`The app did not come up on port ${port}.`, cause].filter(Boolean).join(' '),
        next,
        log,
      });
    }
    report.url = base;
    const browser = await browserOf(chromium);
    try {
      rmSync(path.join(out, 'explore'), { recursive: true, force: true });
      for (const variant of VARIANTS.slice(1)) {
        rmSync(path.join(out, folderOf(variant.key), 'explore'), { recursive: true, force: true });
      }
      const walker = new Walker({ browser, base, report, budget, reads, running: Boolean(running) });
      await walker.warm();
      const deadline = Date.now() + budget.seconds * 1000;
      const explored = await explore({ walker, out, routes, budget, deadline, say });
      if (explored.states.length === 0) {
        return finish({ reason: 'The app came up, but its first screen could not be read.' });
      }
      const walk = walkOf(explored);
      const variants = {
        [VARIANTS[0].key]: {
          size: explored.size,
          seen: new Map(
            walk.places.map((place) => [
              place.id,
              {
                shot: place.state.file.split(path.sep).join('/'),
                via: place.state.via,
                controls: boxesOf(place.state.controls),
                drawn: place.state.drawn ?? null,
              },
            ]),
          ),
        },
      };
      const late = deadline + budget.seconds * 600;
      for await (const variant of VARIANTS.slice(1)) {
        variants[variant.key] = await replay({ walker, out, walk, variant, deadline: late, say });
      }
      const maps = mapsOf(walk, variants);
      const { commit, prefix } = commitOf(root);
      const folder = app.dir === '.' ? prefix : `${prefix}${app.dir.replace(/\/?$/u, '/')}`;
      write(path.join(out, 'map.json'), JSON.stringify(maps));
      write(path.join(out, 'capture.json'), stampOf({ maps, folder, commit, at: report.at }));
      const first = explored.states[0];
      const done = finish({
        ok: true,
        places: explored.states.length,
        presses: explored.presses,
        skipped: [...explored.skipped].map(([label, why]) => ({ label, why })),
        loginWall: first.password,
        overflow: (await mobileOverflow(walker)) ?? false,
        variants: Object.fromEntries(Object.entries(variants).map(([key, one]) => [key, one.seen.size])),
      });
      const html = reportOf({ name: app.name, maps, report: done });
      write(path.join(out, 'index.html'), html);
      write(path.join(out, 'explore', 'index.html'), html.replaceAll('src="explore/', 'src="'));
      say(`explore: ${explored.states.length} places in ${done.seconds} s`);
      return done;
    } finally {
      await browser.close();
    }
  } finally {
    server.stop();
  }
}

async function mobileOverflow(walker) {
  const variant = VARIANTS.find((one) => one.target === TARGETS[1].id);
  const { context, page } = await walker.open(variant);
  try {
    if (!(await walker.reach(page, { route: '/', presses: [] })).ok) {
      return null;
    }
    return (await walker.look(page)).state.overflow;
  } finally {
    await context.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const done = await main(process.argv.slice(2));
    if (done && !done.ok) {
      console.error(done.reason);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(String(error.stack ?? error));
    process.exitCode = 1;
  }
}
