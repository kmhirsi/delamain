#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { COVERAGE } from './coverage.mjs';
import { MOCKUPS, mockupPng, writeRepo, writeScene } from './demo.mjs';
import { divergenceOf, divergenceWords } from './diverge.mjs';
import { reportOf } from './interactions.mjs';
import { CATEGORIES, absentOf, mapOf, sourcesOf } from './places.mjs';
import { KINDS, SCHEMES, TARGETS, VARIANTS, folderOf, notesFor, stepFor } from './targets.mjs';
import { launcherIn } from './stand-in-agent/launcher.mjs';
import { thin } from './reel.mjs';
import { watchOf } from './watch.mjs';
import { shellTokens } from '../webui/v2/shell/tokens.mjs';

const HERE = import.meta.dirname;
const DESKTOP = TARGETS[0].viewport;
export const THEMES = SCHEMES;
const STEP_MS = 60_000;
const REREAD_MS = 180_000;

export function contextOf(story, { target = TARGETS[0].id, scheme = SCHEMES[0] } = {}) {
  if (!THEMES.includes(scheme)) {
    throw new Error(`${story.id}: no theme "${scheme}" (${THEMES.join(' or ')}).`);
  }
  const screen = TARGETS.find((one) => one.id === target)?.viewport;
  if (!screen) {
    throw new Error(`${story.id}: no target "${target}" (${TARGETS.map((one) => one.id).join(' or ')}).`);
  }
  const { width, height, deviceScaleFactor = 1, isMobile = false, hasTouch = false } = screen;
  for (const [name, value] of Object.entries({ width, height, deviceScaleFactor })) {
    if (!(Number.isFinite(value) && value > 0)) {
      throw new Error(`${story.id}: the viewport has no ${name}.`);
    }
  }
  const size = { width, height };
  return {
    theme: scheme,
    size,
    scale: deviceScaleFactor,
    options: {
      viewport: size,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      colorScheme: scheme,
      reducedMotion: 'no-preference',
    },
  };
}

const REST_MS = 900;

const HELP = `delamain journeys: build the journeys of the Web UI, as shots and clips of the app on a demo repo
  [story...]            the stories to build (default: all of ${path.join('journeys', 'stories')})
  --out <dir>           where to write (default: .claude/journeys of the current folder)
  --target <id>         build for one target only: ${TARGETS.map((one) => one.id).join(' or ')} (default: each)
  --theme dark|light    build in one colour scheme only (default: each)
  --no-clips            take the shots only, with no film of a step
  --open                open the board in a browser when it is built
  -h, --help            show this help`;

function stopTree(child) {
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill();
  }
}

const agentBin = () => launcherIn(path.join(tmpdir(), 'delamain-journeys-agent'));

const standInAgents = () => ({ CLAUDE_BIN: agentBin(), AGY_BIN: agentBin() });

function startWebui(root) {
  const child = spawn(
    process.execPath,
    [path.join(HERE, '..', 'webui.mjs'), '--root', root, '--no-open', '--port', '0'],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
      env: { ...process.env, ...standInAgents(), DELAMAIN_REMOTE: 'off' },
    },
  );
  return new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const url = /Web UI: (\S+)/u.exec(text)?.[1];
      if (url) {
        resolve({ url, stop: () => stopTree(child) });
      }
    });
    child.on('exit', (code) => reject(new Error(`The Web UI ended with code ${code}.`)));
  });
}

async function startPair({ browser, root, home, target, how, options }) {
  Object.assign(process.env, standInAgents());
  const { startRemotePair } = await import('../fixtures/remote-pair.mjs');
  const pair = await startRemotePair({ root, dir: home, ...how });
  const through = { proxy: { server: pair.gate }, ignoreHTTPSErrors: true };
  const far = target !== TARGETS[0].id;
  const phones = [];
  const phone = async () => {
    const screen = contextOf({ id: 'phone' }, { target: 'web-mobile', scheme: options.colorScheme }).options;
    const context = await browser.newContext({ ...screen, ...through });
    phones.push(context);
    const page = await context.newPage();
    await page.goto(`${pair.address}v2#home`, { timeout: 90_000 });
  };
  return {
    url: far ? pair.address : pair.url,
    options: far ? through : {},
    hands: { phone, tailscale: async (change) => pair.standIn.change(change) },
    stop: async () => {
      await Promise.all(phones.map((context) => context.close()));
      await pair.close();
    },
  };
}

async function ringOn(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) {
    return false;
  }
  await page.evaluate(
    ([x, y]) => {
      const ring = document.createElement('i');
      ring.style.cssText = `position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;
        border:var(--bar) solid var(--blue);background:color-mix(in srgb, var(--blue) 27%, transparent);z-index:99999;pointer-events:none;transition:all .5s;`;
      document.body.append(ring);
      setTimeout(() => Object.assign(ring.style, { transform: 'scale(1.8)', opacity: '0' }), 250);
      setTimeout(() => ring.remove(), 800);
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  await page.waitForTimeout(300);
  return true;
}

async function boxesOf(page, anchors) {
  const size = page.viewportSize();
  const boxes = {};
  for await (const [name, selector] of Object.entries(anchors ?? {})) {
    const target = page.locator(selector).first();
    const box = (await target.count()) > 0 ? await target.boundingBox() : null;
    boxes[name] = box && {
      x: box.x / size.width,
      y: box.y / size.height,
      w: box.width / size.width,
      h: box.height / size.height,
    };
  }
  return boxes;
}

async function keysOn(page, keys) {
  for await (const key of keys) {
    await page.evaluate((name) => {
      const cap = document.createElement('kbd');
      cap.textContent = name.replace('Control+', 'Ctrl ').replace('Arrow', '');
      cap.style.cssText = `position:fixed;left:50%;bottom:64px;transform:translateX(-50%);padding:var(--space-2) var(--space-4);
        border-radius:var(--radius-node);border:1px solid var(--blue);background:color-mix(in srgb, var(--panel) 93%, transparent);
        color:var(--text);font:600 var(--text-heading) var(--ui);
        z-index:99999;pointer-events:none;transition:opacity .4s;`;
      document.body.append(cap);
      setTimeout(() => (cap.style.opacity = '0'), 600);
      setTimeout(() => cap.remove(), 1000);
    }, key);
    await page.waitForTimeout(250);
    await page.keyboard.press(key);
    await page.waitForTimeout(450);
  }
}

function handsOf(page, root) {
  return {
    page,
    keys: (...keys) => keysOn(page, keys),
    show: (selector) => page.locator(selector).first().scrollIntoViewIfNeeded(),
    tap: async (selector, { moves = false } = {}) => {
      await ringOn(page, selector);
      const target = page.locator(selector).first();
      if (!moves) {
        await target.click();
        return;
      }
      const box = await target.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
    press: (selector) => ringOn(page, selector),
    type: (selector, text) => page.locator(selector).first().pressSequentially(text, { delay: 35 }),
    open: (hash) => page.evaluate((to) => (location.hash = to), hash),
    scene: async (name) => {
      writeScene(root, name);
      const reread = async () => {
        await page.waitForFunction(() => !document.getElementById('refresh')?.disabled, null, { timeout: REREAD_MS });
        await page.evaluate(() => document.getElementById('refresh')?.click());
      };
      await reread();
      await page.waitForTimeout(1500);
      await reread();
    },
  };
}

async function walk(page, journey, { out, hands, size, scale, spots, target, tag, clips }) {
  const steps = [];
  let stopped = false;
  let behind = null;
  for await (const step of journey.steps) {
    const { id, action, caption } = step;
    if (step.none || stopped) {
      steps.push({
        id,
        action,
        caption,
        ...(step.none ? { none: step.none } : { unreached: true, ...(behind ? { behind } : {}) }),
      });
      console.log(`  [${tag}] step ${id}: ${step.none ? 'none on this target' : 'not reached'}`);
      continue;
    }
    const { trigger } = await boxesOf(page, step.trigger ? { trigger: step.trigger } : {});
    const reel = [];
    const films = clips && step.clip;
    if (films) {
      const began = Date.now();
      await page.screencast.start({
        size: { width: size.width * scale, height: size.height * scale },
        quality: 92,
        fps: 30,
        onFrame: ({ data }) => reel.push({ data, at: Date.now() - began }),
      });
    }
    let failed = null;
    let diverged = null;
    let said = '';
    try {
      await step.go?.(hands);
      if (step.settle) {
        await page.waitForSelector(step.settle, { timeout: STEP_MS });
      }
    } catch (error) {
      failed = String(error.message).split('\n').slice(0, 14).join(' | ');
      stopped = true;
      const lost = target === TARGETS[0].id ? null : await divergenceOf(page, step);
      if (lost) {
        diverged = { ...lost, why: divergenceWords(lost) };
        said = ` (${failed})`;
        failed = null;
        behind = id;
      }
    }
    await page.waitForTimeout(step.rest ?? REST_MS);
    let clip = null;
    if (films) {
      await page.screencast.stop();
      mkdirSync(path.join(out, step.id), { recursive: true });
      clip = (failed ? [] : thin(reel)).map(({ data, at }, n) => {
        const file = `${step.id}/${String(n).padStart(3, '0')}.jpg`;
        writeFileSync(path.join(out, file), data);
        return { file, at };
      });
    }
    const shot = `${step.id}.png`;
    await page.screenshot({ path: path.join(out, shot), timeout: 90_000 });
    const anchors = await boxesOf(page, step.anchors);
    steps.push({
      ...(failed ? { failed } : {}),
      ...(diverged ? { diverged } : {}),
      controls: await spots(),
      id: step.id,
      action: step.action,
      caption: step.caption,
      ...(step.place ? { place: step.place } : {}),
      shot,
      clip: clip?.length > 0 ? clip : null,
      trigger: trigger ?? null,
      lands: (await boxesOf(page, step.lands ? { lands: step.lands } : {})).lands ?? null,
      anchors,
      notes: notesFor(step.notes ?? [], anchors, target),
    });
    const line = failed ? `: FAILED, ${failed}` : diverged ? `: diverged, ${diverged.why}${said}` : '';
    console.log(`  [${tag}] step ${step.id}${line}`);
  }
  return steps;
}

function fill(file, mark, data) {
  const json = JSON.stringify(data).replaceAll('<', String.raw`\u003c`);
  return readFileSync(path.join(HERE, file), 'utf8')
    .replace('__TOKENS__', () => shellTokens())
    .replace(mark, () => json);
}

function beatOf(root) {
  const dir = path.join(root, '.claude', 'swarm');
  const beat = () => {
    const now = new Date().toISOString();
    for (const file of existsSync(dir) ? readdirSync(dir) : []) {
      const field = { '.alive': 't', '.json': file.endsWith('-landing.json') && 'beat' }[path.extname(file)];
      if (field) {
        const kept = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
        writeFileSync(path.join(dir, file), JSON.stringify({ ...kept, [field]: now }));
      }
    }
  };
  const timer = setInterval(beat, 10_000);
  return () => clearInterval(timer);
}

async function drawMockups(browser, root) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  try {
    for await (const [file, html] of Object.entries(MOCKUPS)) {
      await page.setContent(html);
      mkdirSync(path.dirname(mockupPng(root, file)), { recursive: true });
      await page.screenshot({ path: mockupPng(root, file), fullPage: true });
    }
  } finally {
    await page.close();
  }
}

async function buildOnce(browser, story, { out, target, scheme, tag, clips = true, retried = false }) {
  const { theme, size, scale, options } = contextOf(story, { target, scheme });
  const journey = { ...stepFor(story, target), steps: story.steps.map((step) => stepFor(step, target)) };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const write = (steps) => {
    const data = {
      id: journey.id,
      story: journey.story,
      about: journey.about,
      target,
      theme,
      size,
      scale,
      steps,
      ...(retried ? { retried } : {}),
    };
    writeFileSync(path.join(out, 'journey.json'), `${JSON.stringify({ ...data, none: journey.none }, null, 2)}\n`);
    const board = fill('board.html', '__JOURNEY__', { ...data, steps: steps.filter((step) => step.shot) });
    writeFileSync(path.join(out, 'index.html'), board);
    return data;
  };
  if (journey.none) {
    writeFileSync(path.join(out, 'interactions.json'), JSON.stringify({ acts: [], hashes: [] }));
    const none = ({ id, action, caption }) => ({ id, action, caption, none: journey.none });
    console.log(`  [${tag}] none on this target`);
    return cardOf(write(journey.steps.map(none)));
  }
  const home = mkdtempSync(path.join(tmpdir(), 'delamain-journey-'));
  const root = writeRepo(home);
  await drawMockups(browser, root);
  writeScene(root, journey.scene);
  if (story.self) {
    const file = path.join(root, 'package.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"name": "notes"', '"name": "@kmhirsi/delamain"'));
  }
  const how = story.remote?.[target];
  const app = how
    ? await startPair({ browser, root, home, target, how, options })
    : { options: {}, hands: {}, ...(await startWebui(root)) };
  const stopBeat = beatOf(root);
  try {
    const context = await browser.newContext({ ...options, ...app.options });
    context.setDefaultTimeout(STEP_MS);
    const page = await context.newPage();
    page.on('pageerror', (error) => console.log(`  [${tag}] PAGE ERROR: ${String(error.message).split('\n')[0]}`));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        console.log(`  [${tag}] CONSOLE ERROR: ${message.text().split('\n')[0]}`);
      }
    });
    page.on('requestfailed', (request) => {
      console.log(`  [${tag}] REQUEST FAILED: ${request.url()} ${request.failure()?.errorText ?? ''}`);
    });
    const watch = await watchOf(page);
    const began = Date.now();
    await page.goto(`${app.url}v2#${journey.start}`, { timeout: 90_000 });
    await page.waitForSelector('body[data-ready]', { timeout: 90_000 });
    console.log(`  [${tag}] ready after ${((Date.now() - began) / 1000).toFixed(1)} s`);
    const hands = watch.hands({ ...handsOf(page, root), ...app.hands });
    const steps = await walk(page, watch.journey(journey), {
      out,
      hands,
      size,
      scale,
      spots: watch.spots,
      target,
      tag,
      clips,
    });
    writeFileSync(path.join(out, 'interactions.json'), JSON.stringify(await watch.finish()));
    await context.close();
    const data = write(steps);
    const stale = steps.flatMap((s) => (s.notes ?? []).filter((n) => !s.anchors[n.on]).map((n) => `${s.id}: ${n.on}`));
    console.log(`  [${tag}] ${stale.length > 0 ? `stale pins: ${stale.join(', ')}` : 'no stale pin'}`);
    return { ...cardOf(data), failed: steps.some((step) => step.failed) };
  } finally {
    stopBeat();
    await app.stop();
    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.log(`  [${tag}] left ${home}: ${error.code ?? error.message}`);
    }
  }
}

async function build(browser, story, options) {
  const { failed, ...card } = await buildOnce(browser, story, options);
  if (!failed) {
    return card;
  }
  console.log(`  [${options.tag}] a step failed: walking the story again`);
  const { failed: _failed, ...second } = await buildOnce(browser, story, { ...options, retried: true });
  return second;
}

function openInBrowser(file) {
  const target = pathToFileURL(file).href;
  const [command, ...args] = { win32: ['cmd', '/c', 'start', '', target], darwin: ['open', target] }[
    process.platform
  ] ?? ['xdg-open', target];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref();
}

export async function stories() {
  const files = readdirSync(path.join(HERE, 'stories')).filter((file) => file.endsWith('.mjs'));
  const loaded = await Promise.all(files.map((file) => import(pathToFileURL(path.join(HERE, 'stories', file)).href)));
  return loaded.map((module) => module.default).toSorted((a, b) => a.order - b.order);
}

export async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      target: { type: 'string' },
      theme: { type: 'string' },
      'no-clips': { type: 'boolean' },
      open: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const known = await stories();
  const all = known.map((story) => story.id);
  const names = positionals.length > 0 ? positionals : all;
  const out = path.resolve(values.out ?? path.join(process.cwd(), '.claude', 'journeys'));
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    throw new Error('The journeys need `playwright-core` (npm install -D playwright-core).');
  }
  const chrome = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(chrome ? { executablePath: chrome } : { channel: 'chrome' }),
  });
  const variants = VARIANTS.filter(
    (one) => (!values.target || one.target === values.target) && (!values.theme || one.scheme === values.theme),
  );
  if (variants.length === 0) {
    throw new Error(`No variant for --target ${values.target ?? 'any'} --theme ${values.theme ?? 'any'}.`);
  }
  console.log(`capture: stories ${names.join(', ')}`);
  console.log(`capture: screens ${variants.map((one) => one.key).join(', ')}`);
  const built = [];
  try {
    await Promise.all(
      variants.map(async ({ key, target, scheme }) => {
        for await (const name of names) {
          const { default: journey } = await import(pathToFileURL(path.join(HERE, 'stories', `${name}.mjs`)).href);
          console.log(`${key}: ${journey.story}`);
          console.log(`  [${key}/${journey.id}] ${journey.steps.length} steps`);
          const card = await build(browser, journey, {
            out: path.join(out, folderOf(key), journey.id),
            target,
            scheme,
            tag: `${key}/${journey.id}`,
            clips: !values['no-clips'],
          });
          if (folderOf(key) === '') {
            built.push(card);
          }
        }
      }),
    );
  } finally {
    await browser.close();
  }
  const listed = readdirSync(out, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && all.includes(entry.name))
    .map((entry) => built.find((b) => b.id === entry.name) ?? readJourney(path.join(out, entry.name)))
    .filter(Boolean)
    .toSorted((a, b) => all.indexOf(a.id) - all.indexOf(b.id));
  const interactions = await reportOf(
    out,
    listed.map((j) => j.id),
  );
  writeFileSync(path.join(out, 'interactions.json'), `${JSON.stringify(interactions, null, 2)}\n`);
  const maps = mapsOf(out, known);
  writeFileSync(path.join(out, 'map.json'), `${JSON.stringify(maps)}\n`);
  const stamp = stampOf({
    maps,
    built: variants.length === VARIANTS.length ? names : [],
    previous: readStamp(out),
    ...codeOf(HERE),
    at: new Date().toISOString(),
  });
  writeFileSync(path.join(out, STAMP), `${JSON.stringify(stamp, null, 2)}\n`);
  const index = fill('index.html', '__JOURNEYS__', { journeys: listed, coverage: COVERAGE, interactions });
  writeFileSync(path.join(out, 'index.html'), index);
  console.log(`wrote ${path.join(out, 'index.html')}`);
  if (values.open) {
    openInBrowser(path.join(out, 'index.html'));
  }
}

export function cardOf({ id, story, about, theme = 'dark', size = DESKTOP, steps: all }) {
  const steps = all.filter((step) => step.shot);
  const stale = steps.flatMap((s) => s.notes.filter((n) => !s.anchors[n.on])).length;
  const covers = steps.slice(0, size.height > size.width ? 3 : 1).map((s) => `${id}/${s.shot}`);
  return { id, story, about, theme, size, steps: steps.length, cover: covers[0], covers, stale };
}

export function journeyOf(out, id, known, folder = '') {
  const read = (file) => JSON.parse(readFileSync(path.join(out, folder, id, file), 'utf8'));
  try {
    const { acts, hashes } = read('interactions.json');
    const category = known.find((story) => story.id === id)?.category ?? CATEGORIES.at(-1).id;
    return { ...read('journey.json'), base: [folder, id].filter(Boolean).join('/'), category, uses: { acts, hashes } };
  } catch {
    return null;
  }
}

export function mapsOf(out, known) {
  const maps = {};
  for (const { key, target, scheme } of VARIANTS) {
    const journeys = known.map((story) => journeyOf(out, story.id, known, folderOf(key))).filter(Boolean);
    if (journeys.length > 0) {
      const map = { ...mapOf({ journeys, coverage: COVERAGE }), target, scheme };
      const reference = maps[`${TARGETS[0].id}-${scheme}`] ?? maps[VARIANTS[0].key];
      maps[key] = target === TARGETS[0].id || !reference ? map : absentOf(map, reference);
    }
  }
  const targets = new Set(TARGETS.map((target) => target.id));
  return {
    kinds: KINDS.map((kind) => Object.assign({}, kind, { target: targets.has(kind.id) })),
    schemes: SCHEMES,
    maps,
  };
}

export const STAMP = 'capture.json';

function readStamp(out) {
  try {
    return JSON.parse(readFileSync(path.join(out, STAMP), 'utf8'));
  } catch {
    return null;
  }
}

export function codeOf(dir, run = spawnSync) {
  const git = (...args) => {
    const r = run('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true });
    return r.status === 0 ? String(r.stdout).trim() : null;
  };
  const top = git('rev-parse', '--show-toplevel');
  const commit = git('rev-parse', 'HEAD');
  const v2 = path.join(dir, '..', 'webui', 'v2');
  const prefix = top ? `${path.relative(top, v2).split(path.sep).join('/')}/` : 'skills/ticket-swarm/webui/v2/';
  return { commit, prefix };
}

export function stampOf({ maps, built, previous, commit, prefix, at }) {
  const places = {};
  const through = {};
  for (const map of Object.values(maps.maps)) {
    for (const place of map.places.filter((one) => !one.absent)) {
      places[place.id] ??= sourcesOf(place).map((folder) => `${prefix}${folder}`);
    }
    for (const story of map.stories) {
      const went = story.steps.filter((step) => step.state === 'walked' || step.state === 'failed');
      through[story.id] = [...new Set([...(through[story.id] ?? []), ...went.map((step) => step.place)])];
    }
  }
  const stamped = {};
  for (const [id, ids] of Object.entries(through)) {
    const before = previous?.stories?.[id];
    const stamp = built.includes(id) ? { commit, at } : { commit: before?.commit ?? null, at: before?.at ?? null };
    stamped[id] = { ...stamp, places: ids.toSorted() };
  }
  return { version: 1, commit, at, places, stories: stamped };
}

function readJourney(dir) {
  try {
    return cardOf(JSON.parse(readFileSync(path.join(dir, 'journey.json'), 'utf8')));
  } catch {
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exit(1);
  }
}
