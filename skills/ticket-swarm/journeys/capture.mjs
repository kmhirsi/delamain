#!/usr/bin/env node
// Capture the journeys of the Web UI on the demo repo: a shot per step, the boxes of its anchors, the frames of
// each transition that asks for a clip, a board page to read them, and the map of the places the journeys were in
// (`map.json`, for the Design view). Each story is captured once per variant: each target of the app
// (`targets.mjs`) in each colour scheme. Nothing it writes is committed: the journeys are built again from the
// code, so they follow the app.
// Usage: node capture.mjs [story...] [--out <dir>] [--target <id>] [--theme dark|light] [--open]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { COVERAGE } from './coverage.mjs';
import { writeRepo, writeScene } from './demo.mjs';
import { reportOf } from './interactions.mjs';
import { CATEGORIES, absentOf, mapOf, sourcesOf } from './places.mjs';
import { KINDS, SCHEMES, TARGETS, VARIANTS, folderOf, notesFor, stepFor } from './targets.mjs';
import { launcherIn } from './stand-in-agent/launcher.mjs';
import { thin } from './reel.mjs';
import { watchOf } from './watch.mjs';

const HERE = import.meta.dirname;
/** The screen of the reference target: one desktop window. */
const DESKTOP = TARGETS[0].viewport;
export const THEMES = SCHEMES;
/** How long a step waits for its control or for what it lands on, before it is a step that failed. */
const STEP_MS = 15_000;

/**
 * The browser context of `story` in a variant: the screen of its `target` and its colour `scheme`.
 * Gives the size the boxes of the anchors are measured against, and the options of `browser.newContext`.
 * @param {{ id: string }} story
 * @param {{ target?: string, scheme?: string }} [variant] the reference target in the dark scheme with none
 */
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

/** The real GPU on Windows: the page draws with WebGL, which the software renderer shows wrong. */
const GPU = ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'].concat(
  process.platform === 'win32' ? ['--use-angle=d3d11'] : [],
);
/** How long the page rests after a step, so its animation ends before the shot. */
const REST_MS = 900;

const HELP = `delamain journeys: build the journeys of the Web UI, as shots and clips of the app on a demo repo
  [story...]            the stories to build (default: all of ${path.join('journeys', 'stories')})
  --out <dir>           where to write (default: .claude/journeys of the current folder)
  --target <id>         build for one target only: ${TARGETS.map((one) => one.id).join(' or ')} (default: each)
  --theme dark|light    build in one colour scheme only (default: each)
  --open                open the board in a browser when it is built
  -h, --help            show this help`;

/** Ends the Web UI and every agent it started: on Windows a process does not take its children with it. */
function stopTree(child) {
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill();
  }
}

/** Start the Web UI on `root` in a process of its own. Gives its address and the process. */
function startWebui(root) {
  const child = spawn(
    process.execPath,
    [path.join(HERE, '..', 'webui.mjs'), '--root', root, '--no-open', '--port', '0'],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
      // Every agent the app starts is the stand-in: a control that starts a run costs nothing and changes nothing.
      env: { ...process.env, CLAUDE_BIN: launcherIn(path.join(tmpdir(), 'delamain-journeys-agent')) },
    },
  );
  return new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const url = /Web UI: (\S+)/u.exec(text)?.[1];
      if (url) {
        resolve({ url, child });
      }
    });
    child.on('exit', (code) => reject(new Error(`The Web UI ended with code ${code}.`)));
  });
}

/** Draw a ring at the middle of `selector`: the clip has no pointer of its own. False when it is not there. */
async function ringOn(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) {
    return false;
  }
  await page.evaluate(
    ([x, y]) => {
      const ring = document.createElement('i');
      ring.style.cssText = `position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;
        border:3px solid #58a6ff;background:#58a6ff44;z-index:99999;pointer-events:none;transition:all .5s;`;
      document.body.append(ring);
      setTimeout(() => Object.assign(ring.style, { transform: 'scale(1.8)', opacity: '0' }), 250);
      setTimeout(() => ring.remove(), 800);
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  await page.waitForTimeout(300);
  return true;
}

/**
 * The box of each anchor as fractions of the viewport, which is `size` CSS px whatever the scale of the screen;
 * `null` for an anchor that is not on the page.
 */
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

/** Press `keys` one after the other, and show each as a key cap: the clip has no keyboard of its own. */
async function keysOn(page, keys) {
  for await (const key of keys) {
    await page.evaluate((name) => {
      const cap = document.createElement('kbd');
      cap.textContent = name.replace('Control+', 'Ctrl ').replace('Arrow', '');
      cap.style.cssText = `position:fixed;left:50%;bottom:64px;transform:translateX(-50%);padding:8px 16px;
        border-radius:8px;border:1px solid #58a6ff;background:#0d1117ee;color:#e6edf3;font:600 20px system-ui;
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

/**
 * What a step can do. `tap` clicks for real, and `keys` presses keys. `press` only shows the click: the story
 * then moves the demo repo to the `scene` that the click leads to, so no agent runs and nothing is sent to GitHub.
 */
function handsOf(page, root) {
  return {
    page,
    keys: (...keys) => keysOn(page, keys),
    show: (selector) => page.locator(selector).first().scrollIntoViewIfNeeded(),
    tap: async (selector) => {
      await ringOn(page, selector);
      await page.locator(selector).first().click();
    },
    press: (selector) => ringOn(page, selector),
    type: (selector, text) => page.locator(selector).first().pressSequentially(text, { delay: 35 }),
    open: (hash) => page.evaluate((to) => (location.hash = to), hash),
    scene: async (name) => {
      writeScene(root, name);
      // The page reads the recorded data again: its own Refresh, with no pointer shown.
      await page.evaluate(() => document.getElementById('refresh')?.click());
    },
  };
}

/**
 * Walk the steps of `journey`. A step that the target has none of (`none`) is written with its reason, and the
 * walk goes on. A step that cannot be done (its control is not there, or what it lands on never shows) is written
 * as `failed`, with a shot of the screen it stopped on; the steps after it are `unreached`.
 */
async function walk(page, journey, { out, hands, size, scale, spots, target }) {
  const steps = [];
  let stopped = false;
  for await (const step of journey.steps) {
    const { id, action, caption } = step;
    if (step.none || stopped) {
      steps.push({ id, action, caption, ...(step.none ? { none: step.none } : { unreached: true }) });
      console.log(`  step ${id}: ${step.none ? 'none on this target' : 'not reached'}`);
      continue;
    }
    // The element the owner acts on is measured on the screen before the step: it belongs to the frame before.
    const { trigger } = await boxesOf(page, step.trigger ? { trigger: step.trigger } : {});
    // A clip is the frames of the transition as images: they stay sharp where a compressed video does not.
    const reel = [];
    if (step.clip) {
      const began = Date.now();
      await page.screencast.start({
        size: { width: size.width * scale, height: size.height * scale },
        quality: 92,
        fps: 30,
        onFrame: ({ data }) => reel.push({ data, at: Date.now() - began }),
      });
    }
    let failed = null;
    try {
      await step.go?.(hands);
      if (step.settle) {
        await page.waitForSelector(step.settle, { timeout: STEP_MS });
      }
    } catch (error) {
      failed = String(error.message).split('\n').slice(0, 14).join(' | ');
      stopped = true;
    }
    await page.waitForTimeout(step.rest ?? REST_MS);
    let clip = null;
    if (step.clip) {
      await page.screencast.stop();
      mkdirSync(path.join(out, step.id), { recursive: true });
      clip = (failed ? [] : thin(reel)).map(({ data, at }, n) => {
        const file = `${step.id}/${String(n).padStart(3, '0')}.jpg`;
        writeFileSync(path.join(out, file), data);
        return { file, at };
      });
    }
    const shot = `${step.id}.png`;
    await page.screenshot({ path: path.join(out, shot) });
    const anchors = await boxesOf(page, step.anchors);
    steps.push({
      ...(failed ? { failed } : {}),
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
    console.log(failed ? `  step ${step.id}: FAILED, ${failed}` : `  step ${step.id}`);
  }
  return steps;
}

/** The page `file` with `data` in the place of `mark`, as JSON that cannot end the script it sits in. */
function fill(file, mark, data) {
  const json = JSON.stringify(data).replaceAll('<', String.raw`\u003c`);
  return readFileSync(path.join(HERE, file), 'utf8').replace(mark, () => json);
}

/** Build one journey into `out` for the variant of `target` in `scheme`. Gives what the index says of it. */
/**
 * The beat of the stand-in runner: a run counts as live for two minutes after its last beat, and a story on a loaded
 * machine takes longer, so the beat is written again every 10 s, as a runner does. Returns the stop.
 */
function beatOf(root) {
  const dir = path.join(root, '.claude', 'swarm');
  const beat = () => {
    for (const file of existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.alive')) : []) {
      const alive = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
      writeFileSync(path.join(dir, file), JSON.stringify({ ...alive, t: new Date().toISOString() }));
    }
  };
  const timer = setInterval(beat, 10_000);
  return () => clearInterval(timer);
}

async function build(browser, story, { out, target, scheme }) {
  const { theme, size, scale, options } = contextOf(story, { target, scheme });
  const journey = { ...stepFor(story, target), steps: story.steps.map((step) => stepFor(step, target)) };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const write = (steps) => {
    const data = { id: journey.id, story: journey.story, about: journey.about, target, theme, size, scale, steps };
    writeFileSync(path.join(out, 'journey.json'), `${JSON.stringify({ ...data, none: journey.none }, null, 2)}\n`);
    // The board shows the steps that have a shot.
    const board = fill('board.html', '__JOURNEY__', { ...data, steps: steps.filter((step) => step.shot) });
    writeFileSync(path.join(out, 'index.html'), board);
    return data;
  };
  if (journey.none) {
    // The target has none of this story: each step is written with the reason, and no browser opens.
    writeFileSync(path.join(out, 'interactions.json'), JSON.stringify({ acts: [], hashes: [] }));
    const none = ({ id, action, caption }) => ({ id, action, caption, none: journey.none });
    return cardOf(write(journey.steps.map(none)));
  }
  const home = mkdtempSync(path.join(tmpdir(), 'delamain-journey-'));
  const root = writeRepo(home);
  writeScene(root, journey.scene);
  const { url, child } = await startWebui(root);
  const stopBeat = beatOf(root);
  try {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(STEP_MS);
    const page = await context.newPage();
    // Each use of the app, the controls on the screen and the code that ran, for the interactions report.
    const watch = await watchOf(page);
    await page.goto(`${url}v2#${journey.start}`);
    await page.waitForSelector('body[data-ready]', { timeout: 90_000 });
    const hands = watch.hands(handsOf(page, root));
    const steps = await walk(page, watch.journey(journey), { out, hands, size, scale, spots: watch.spots, target });
    writeFileSync(path.join(out, 'interactions.json'), JSON.stringify(await watch.finish()));
    await context.close();
    const data = write(steps);
    const stale = steps.flatMap((s) => (s.notes ?? []).filter((n) => !s.anchors[n.on]).map((n) => `${s.id}: ${n.on}`));
    console.log(stale.length > 0 ? `  stale pins: ${stale.join(', ')}` : '  no stale pin');
    return cardOf(data);
  } finally {
    stopBeat();
    stopTree(child);
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function openInBrowser(file) {
  const target = pathToFileURL(file).href;
  const [command, ...args] = { win32: ['cmd', '/c', 'start', '', target], darwin: ['open', target] }[
    process.platform
  ] ?? ['xdg-open', target];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref();
}

/** Every story of `stories/`, in the order the index shows them. */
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
    args: GPU,
  });
  const variants = VARIANTS.filter(
    (one) => (!values.target || one.target === values.target) && (!values.theme || one.scheme === values.theme),
  );
  if (variants.length === 0) {
    throw new Error(`No variant for --target ${values.target ?? 'any'} --theme ${values.theme ?? 'any'}.`);
  }
  const built = [];
  try {
    // The variants are captured side by side, each with its stories one after the other.
    await Promise.all(
      variants.map(async ({ key, target, scheme }) => {
        for await (const name of names) {
          const { default: journey } = await import(pathToFileURL(path.join(HERE, 'stories', `${name}.mjs`)).href);
          console.log(`${key}: ${journey.story}`);
          const card = await build(browser, journey, {
            out: path.join(out, folderOf(key), journey.id),
            target,
            scheme,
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
  // The index lists every journey that is built in the folder, also those of an earlier run.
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
  // The maps of the Design view: for each variant built in the folder, the places of its journeys and the ways
  // between them.
  const maps = mapsOf(out, known);
  writeFileSync(path.join(out, 'map.json'), `${JSON.stringify(maps)}\n`);
  // The stamp: the commit of the app each story was captured at, and the code of each place. A story counts as
  // captured only when every variant of it was.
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

/**
 * What the index says of a built journey (its `journey.json`): a card with its first shot, and for a screen
 * taller than wide the first three, side by side.
 */
export function cardOf({ id, story, about, theme = 'dark', size = DESKTOP, steps: all }) {
  const steps = all.filter((step) => step.shot);
  const stale = steps.flatMap((s) => s.notes.filter((n) => !s.anchors[n.on])).length;
  const covers = steps.slice(0, size.height > size.width ? 3 : 1).map((s) => `${id}/${s.shot}`);
  return { id, story, about, theme, size, steps: steps.length, cover: covers[0], covers, stale };
}

/**
 * What the map needs of the journey `id` built in `out`, in the folder `folder` of its variant: its steps, its
 * uses, where its files are (`base`), and the category of its story (the last one, for a journey whose story file
 * is gone). Null when the variant has no such journey.
 */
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

/**
 * The maps of the Design view, of the journeys built in `out`: the kinds of target, the targets and the schemes
 * of the app, and the map of each variant that has a journey. A variant of another target than the reference has
 * what it does not reach of the reference in the same scheme, as absent.
 */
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

/** The stamp of the capture in the journeys folder: `capture.json`. */
export const STAMP = 'capture.json';

/** The stamp in the journeys folder `out`; null with none, or one that cannot be read. */
function readStamp(out) {
  try {
    return JSON.parse(readFileSync(path.join(out, STAMP), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The code the capture is of, the app in the checkout of `dir`: its commit, and the folder of `webui/v2/` relative
 * to the top of that checkout, as git names paths (`skills/ticket-swarm/webui/v2/`). A commit of null out of git.
 */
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

/**
 * The stamp of a capture, `capture.json`: when it ran and at which commit of the app, and for the freshness of the
 * Design view and the re-capture after a landing, the places each story went through and the folders of the code
 * of each place, as git names them (`prefix` + the folder under `webui/v2/`).
 * A story of `built` is stamped `commit` and `at`; another keeps its stamp of `previous`, or has none (null).
 * @param {{ maps: { maps: Record<string, { stories: object[], places: object[] }> }, built: string[],
 *   previous: object | null, commit: string | null, prefix: string, at: string }} input
 * @returns {{ version: 1, commit: string | null, at: string, places: Record<string, string[]>,
 *   stories: Record<string, { commit: string | null, at: string | null, places: string[] }> }}
 */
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

/** What the index says of a journey built by an earlier run; null when the folder holds none. */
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
