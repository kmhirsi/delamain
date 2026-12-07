// The Codebase view (#232, SPEC 5.10) in a browser. The page and its view model are from a real server on the recorded
// fixture; `GET /codebase` is answered by the real route on the architecture fixture repo. The canvas is read through
// what it is told to draw: each text with its place and colour, and each stroke with its width on the screen.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../fixtures/architecture-harness.mjs';
import { pageRoutes } from './webui-routes.mjs';
import { startServer } from './webui-server.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const VIEWPORT = { width: 1440, height: 900 };
/** The lines of each file after the padding, so its block has room for its text. */
const SIZES = {
  'saves/format.mjs': 3111,
  'saves/store.mjs': 900,
  'saves/index.mjs': 900,
  'webui/play.mjs': 900,
  'webui/hud.mjs': 900,
  'rendering/draw.mjs': 900,
  'physics/index.mjs': 900,
};

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** The architecture fixture with larger files, one package import and a quality record of its HEAD. */
function codebaseRepo() {
  const repo = makeArchitectureRepo();
  const store = path.join(repo.root, 'saves/store.mjs');
  writeFileSync(store, `import { EventEmitter } from 'node:events';\n${readFileSync(store, 'utf8')}`);
  for (const [file, lines] of Object.entries(SIZES)) {
    const full = path.join(repo.root, file);
    const have = readFileSync(full, 'utf8').split('\n').length - 1;
    appendFileSync(full, '// pad\n'.repeat(lines - have));
  }
  git(repo.root, 'commit', '-q', '--no-verify', '-a', '-m', 'Larger files');
  const record = {
    sha: git(repo.root, 'rev-parse', 'HEAD'),
    at: '2026-05-15T10:00:00.000Z',
    grade: 'B',
    ratio: 0.08,
    coverageGrade: 'C',
    note: '',
    files: [
      {
        file: 'saves/format.mjs',
        grade: 'C',
        ratio: 0.15,
        minutes: 30,
        lines: 3111,
        issues: [{ check: 'return-statements', line: 12, value: 6, threshold: 4 }],
        churn: 4,
        hotspot: 100,
        coverage: 0.43,
        coverageGrade: 'F',
      },
    ],
  };
  const file = path.join(repo.root, '.claude', 'swarm', 'quality.jsonl');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  return repo;
}

let chrome = null;
let repo = null;
let api = null;
let snapshotText = '';

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };

before(async () => {
  if (SKIP) return;
  repo = codebaseRepo();
  const routes = pageRoutes({ root: repo.root, orch: {}, changed() {}, saved: async () => {} });
  api = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', done));
  const answer = await fetch(`http://127.0.0.1:${api.address().port}/codebase`);
  assert.equal(answer.status, 200);
  snapshotText = await answer.text();
});

after(async () => {
  api?.closeAllConnections();
  api?.close();
  repo?.cleanup();
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

/** Runs in the page: keeps each text and stroke of every 2D canvas, in screen pixels. */
function recordCanvas() {
  const log = { texts: [], strokes: [] };
  globalThis.drawn = log;
  const proto = CanvasRenderingContext2D.prototype;
  for (const name of ['fillText', 'strokeText']) {
    const real = proto[name];
    proto[name] = function (text, x, y, ...rest) {
      const m = this.getTransform();
      const box = this.canvas.getBoundingClientRect?.();
      const ratio = box?.width ? this.canvas.width / box.width : 1;
      log.texts.push({
        text: String(text),
        x: (m.a * x + m.c * y + m.e) / ratio,
        y: (m.b * x + m.d * y + m.f) / ratio,
        colour: String(this.fillStyle),
      });
      return real.call(this, text, x, y, ...rest);
    };
  }
  const stroke = proto.stroke;
  proto.stroke = function (...args) {
    const m = this.getTransform();
    const box = this.canvas.getBoundingClientRect?.();
    const ratio = box?.width ? this.canvas.width / box.width : 1;
    log.strokes.push(Math.round(((this.lineWidth * Math.hypot(m.a, m.b)) / ratio) * 10) / 10);
    return stroke.apply(this, args);
  };
}

async function open(t, { hash = '#codebase', theme = 'dark' } = {}) {
  const root = tempDir(t, 'webui-codebase-');
  cpSync(FIXTURE, root, { recursive: true });
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-codebase-home-') });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme, reducedMotion: 'reduce' });
  t.after(() => context.close());
  await context.addInitScript(recordCanvas);
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const reads = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/codebase') reads.push(request.method());
  });
  await page.route(
    (url) => url.pathname === '/codebase',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: snapshotText }),
  );
  const base = server.url.replace(/\/$/u, '');
  await page.goto(`${base}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, reads };
}

const canvasOf = (page) => page.locator('#view canvas');
const scaleLabel = (page) => page.locator('#view').getByText(/^\s*\d+\s?%\s*$/u);
const scaleOf = async (page) => Number.parseInt(await scaleLabel(page).first().textContent(), 10);
const settle = async (page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await sleep(150);
};

/** The Codebase view with its world drawn. */
async function codebase(t, options) {
  const opened = await open(t, options);
  await canvasOf(opened.page).waitFor();
  await opened.page.waitForFunction(() => globalThis.drawn.texts.some((one) => one.text === 'Saves'));
  return opened;
}

/** What one redraw of the canvas holds: the world is dragged a little and back, and only the way back is kept. */
async function frame(page) {
  const box = await canvasOf(page).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y);
  await settle(page);
  await page.evaluate(() => {
    globalThis.drawn.texts.length = 0;
    globalThis.drawn.strokes.length = 0;
  });
  await page.mouse.move(x, y);
  await settle(page);
  await page.mouse.up();
  const drawn = await page.evaluate(() => globalThis.drawn);
  const text = drawn.texts
    .map((one) => one.text)
    .join(' ')
    .replaceAll(/\s+/gu, ' ');
  return { ...drawn, text };
}

/** Where the name of the part Saves is drawn, in pixels of the canvas. */
async function savesAt(page) {
  const { texts } = await frame(page);
  const found = texts.findLast((one) => one.text === 'Saves');
  assert.ok(found, 'the name of the part Saves is drawn');
  return found;
}

/** Sizes the window until the fitted repo is at `percent`. */
async function fitAt(page, percent) {
  let { width, height } = VIEWPORT;
  for await (const target of Array.from({ length: 40 }, () => percent)) {
    await page.keyboard.press('0');
    await settle(page);
    const now = await scaleOf(page);
    if (now === target) return;
    const factor = percent / now;
    const step = Math.sign(percent - now);
    width = Math.round(width * factor) === width ? width + step : Math.round(width * factor);
    height = Math.round(height * factor) === height ? height + step : Math.round(height * factor);
    await page.setViewportSize({ width, height });
    await settle(page);
  }
  assert.fail(`the fitted repo never was at ${percent}%, last ${await scaleOf(page)}%`);
}

void test('the nav entry Codebase opens #codebase, with its head and controls', OPTIONS, async (t) => {
  const { page } = await open(t, { hash: '#map' });
  await page
    .getByRole('link', { name: /codebase/iu })
    .first()
    .click();
  await page.waitForFunction(() => document.querySelector('#view')?.dataset.view === 'codebase');
  assert.match(await page.evaluate(() => location.hash), /^#codebase/u);
  await canvasOf(page).waitFor();
  assert.equal(await canvasOf(page).count(), 1, 'one canvas');

  const snapshot = JSON.parse(snapshotText);
  const lines = snapshot.files.reduce((sum, file) => sum + file.lines, 0).toLocaleString('en-US');
  const parts = snapshot.parts.length;
  const size = new RegExp(
    `(${parts}|${parts - 1}) parts\\s*·\\s*${snapshot.files.length} files\\s*·\\s*${lines} lines\\s*·\\s*${snapshot.stories.length} stories`,
    'u',
  );
  const view = page.locator('#view');
  await view.getByText(size).first().waitFor();
  await view
    .getByText(/\brepo\b/iu)
    .first()
    .waitFor();
  await view.getByText('Structure', { exact: true }).first().waitFor();
  for await (const name of [/^\s*(\+|zoom in)\s*$/iu, /^\s*(−|-|zoom out)\s*$/iu, /^\s*fit\b/iu]) {
    assert.equal(await view.getByRole('button', { name }).count(), 1, `a button ${name}`);
  }
  const canvas = await canvasOf(page).boundingBox();
  const label = await scaleLabel(page).first().boundingBox();
  assert.ok(label.x < canvas.x + canvas.width / 3, 'the scale is at the left');
  assert.ok(label.y > canvas.y + (canvas.height * 2) / 3, 'the scale is at the bottom');
});

void test('the snapshot is read once, not on each navigation', OPTIONS, async (t) => {
  const { page, reads } = await codebase(t);
  for await (const hash of ['#map', '#codebase', '#health', '#codebase']) {
    await page.evaluate((next) => {
      location.hash = next;
    }, hash);
    await page.waitForFunction((want) => `#${document.querySelector('#view')?.dataset.view}` === want, hash);
    await settle(page);
  }
  await canvasOf(page).waitFor();
  assert.deepEqual(reads, ['GET']);
});

void test('the wheel zooms at the pointer, a drag moves the world and 0 fits again', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const hash = await page.evaluate(() => location.hash);
  const fitted = await scaleOf(page);
  const start = await savesAt(page);
  const box = await canvasOf(page).boundingBox();

  await page.mouse.move(box.x + start.x, box.y + start.y);
  await page.mouse.wheel(0, -200);
  await settle(page);
  assert.ok((await scaleOf(page)) > fitted, 'the wheel zooms in');
  const zoomed = await savesAt(page);
  assert.ok(Math.hypot(zoomed.x - start.x, zoomed.y - start.y) < 6, 'the point under the pointer stays');

  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 60, centre.y + 40, { steps: 4 });
  await page.mouse.up();
  const moved = await savesAt(page);
  assert.ok(Math.abs(moved.x - zoomed.x - 60) < 3 && Math.abs(moved.y - zoomed.y - 40) < 3, 'the world follows');
  assert.equal(await page.evaluate(() => location.hash), hash, 'the camera is no part of the route');

  await page.keyboard.press('0');
  await settle(page);
  assert.equal(await scaleOf(page), fitted, '0 fits the scale');
  const again = await savesAt(page);
  assert.ok(Math.hypot(again.x - start.x, again.y - start.y) < 3, '0 fits the place');
});

void test('the zoom stops at 900% and at 30%, and the buttons zoom and fit', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const view = page.locator('#view');
  const fitted = await scaleOf(page);
  const box = await canvasOf(page).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for await (const [delta, limit] of [
    [-1000, 900],
    [1000, 30],
  ]) {
    for await (const turned of Array.from({ length: 40 }, () => delta)) {
      await page.mouse.wheel(0, turned);
    }
    await settle(page);
    assert.equal(await scaleOf(page), limit);
  }
  await view.getByRole('button', { name: /^\s*fit\b/iu }).click();
  await settle(page);
  assert.equal(await scaleOf(page), fitted, 'Fit');
  await view.getByRole('button', { name: /^\s*(\+|zoom in)\s*$/iu }).click();
  await settle(page);
  const closer = await scaleOf(page);
  assert.ok(closer > fitted, '+ zooms in');
  await view.getByRole('button', { name: /^\s*(−|-|zoom out)\s*$/iu }).click();
  await settle(page);
  assert.ok((await scaleOf(page)) < closer, '− zooms out');
});

const ALWAYS = [/Web UI/u, /Saves/u, /Rendering/u, /Save store/u, /Play a level/u];
const FROM_145 = [/loadSave/u, /writeSave/u, /format\.mjs/u, /store\.mjs/u, /Reads and writes the saves/u];
const OVER_290 = [/file format of a save/u, /3,?111/u, /Some debt/u, /Thinly tested/u];

for (const [percent, level] of [
  [144, 1],
  [146, 2],
  [289, 2],
  [291, 3],
]) {
  void test(`at ${percent}% the canvas shows level ${level}`, OPTIONS, async (t) => {
    const { page } = await codebase(t);
    await fitAt(page, percent);
    const { text } = await frame(page);
    for (const pattern of ALWAYS) {
      assert.match(text, pattern, `shown at every level: ${pattern}`);
    }
    for (const [patterns, from] of [
      [FROM_145, 2],
      [OVER_290, 3],
    ]) {
      for (const pattern of patterns) {
        assert.equal(pattern.test(text), level >= from, `${pattern} at ${percent}%`);
      }
    }
  });
}

void test('the packages a part imports are on the map', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  await fitAt(page, 200);
  assert.match((await frame(page)).text, /\b(node:)?events\b/u);
});

void test('lines keep their width on the screen at every scale', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const widths = [];
  for await (const percent of [160, 260]) {
    await fitAt(page, percent);
    const { strokes } = await frame(page);
    assert.ok(strokes.length > 0, 'wires and edges are stroked');
    widths.push([...new Set(strokes)].toSorted((a, b) => a - b));
  }
  assert.deepEqual(widths[1], widths[0]);
});

void test('the canvas is drawn in the colours of the dark and of the light theme', OPTIONS, async (t) => {
  const colours = [];
  for await (const theme of ['dark', 'light']) {
    const { page } = await codebase(t, { theme });
    colours.push((await savesAt(page)).colour);
  }
  assert.notEqual(colours[0], colours[1]);
});

void test(
  'under 900 px the outline shows and the canvas is aria-hidden; at 1200 px the reverse',
  OPTIONS,
  async (t) => {
    const { page } = await codebase(t);
    const outline = page.getByRole('link', { name: 'Saves', exact: true });
    await page.setViewportSize({ width: 800, height: 900 });
    await settle(page);
    assert.equal(await canvasOf(page).getAttribute('aria-hidden'), 'true');
    assert.equal(await outline.first().isVisible(), true);
    await page.setViewportSize({ width: 1200, height: 900 });
    await settle(page);
    assert.notEqual(await canvasOf(page).getAttribute('aria-hidden'), 'true');
    assert.equal(await outline.first().isVisible(), false);
  },
);
