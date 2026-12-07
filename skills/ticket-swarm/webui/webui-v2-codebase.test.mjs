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
import { layoutWorld } from './v2/codebase-layout.mjs';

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
  const log = { texts: [], strokes: [], lines: [] };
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
        alpha: this.globalAlpha,
        filter: this.filter,
      });
      return real.call(this, text, x, y, ...rest);
    };
  }
  // The points of the path being built, in the units they are given in: those of the world.
  const paths = new WeakMap();
  for (const name of ['beginPath', 'moveTo', 'lineTo']) {
    const real = proto[name];
    proto[name] = function (...args) {
      if (name === 'beginPath') paths.set(this, []);
      else paths.get(this)?.push(args);
      return real.apply(this, args);
    };
  }
  const stroke = proto.stroke;
  proto.stroke = function (...args) {
    const m = this.getTransform();
    const box = this.canvas.getBoundingClientRect?.();
    const ratio = box?.width ? this.canvas.width / box.width : 1;
    log.strokes.push(Math.round(((this.lineWidth * Math.hypot(m.a, m.b)) / ratio) * 10) / 10);
    log.lines.push((paths.get(this) ?? []).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' '));
    return stroke.apply(this, args);
  };
}

async function open(t, { hash = '#codebase', theme = 'dark', motion = 'reduce', body = snapshotText } = {}) {
  const root = tempDir(t, 'webui-codebase-');
  cpSync(FIXTURE, root, { recursive: true });
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-codebase-home-') });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme, reducedMotion: motion });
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
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body }),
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
  await page.mouse.up();
  await settle(page);
  await page.mouse.down();
  await page.evaluate(() => {
    globalThis.drawn.texts.length = 0;
    globalThis.drawn.strokes.length = 0;
    globalThis.drawn.lines.length = 0;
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

// Focus, dimming and Interfaces only (#233).

const placeOf = (page) => page.evaluate(() => decodeURIComponent(location.hash.split('?')[0]));
const atPlace = (page, want) =>
  page.waitForFunction((hash) => decodeURIComponent(location.hash.split('?')[0]) === hash, want);

/** Clicks the canvas on the text `label` as it is drawn now. */
async function clickText(page, label) {
  const { texts } = await frame(page);
  const found = texts.findLast((one) => one.text === label);
  assert.ok(found, `${label} is drawn`);
  const box = await canvasOf(page).boundingBox();
  await page.mouse.click(box.x + found.x + 6, box.y + found.y - 3);
  await settle(page);
}

/** Zooms with the wheel until the names of the interfaces and of the files show. */
async function zoomToNames(page) {
  const box = await canvasOf(page).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const now = await scaleOf(page);
  await page.mouse.wheel(0, -Math.log(200 / now) / 0.0015);
  await settle(page);
  const scale = await scaleOf(page);
  assert.ok(scale > 145 && scale < 290, `at the level of the names: ${scale}%`);
}

/** How each of `labels` is drawn: colour and opacity. */
async function looks(page, labels) {
  const { texts } = await frame(page);
  return Object.fromEntries(
    labels.map((label) => {
      const one = texts.findLast((text) => text.text === label);
      assert.ok(one, `${label} is drawn`);
      return [label, `${one.colour} ${one.alpha} ${one.filter}`];
    }),
  );
}

/** Asserts that the `lit` texts look as on the plain map, and the `dim` ones do not. */
async function assertLooks(page, plain, { lit, dim }) {
  const now = await looks(page, [...lit, ...dim]);
  for (const label of lit) assert.equal(now[label], plain[label], `${label} stays lit`);
  for (const label of dim) assert.notEqual(now[label], plain[label], `${label} is dimmed`);
}

/** The looks of `labels` on the map with no focus. */
async function plainLooks(page, labels) {
  await zoomToNames(page);
  const plain = await looks(page, labels);
  await page.keyboard.press('0');
  await settle(page);
  return plain;
}

const AROUND_CLI = {
  lit: ['Command line', 'loadSave', 'hud.mjs'],
  dim: ['writeSave', 'store.mjs', 'palette.mjs', 'step', 'Helpers'],
};

void test(
  'a click on a part changes the route and the camera, and dims what it is not wired to',
  OPTIONS,
  async (t) => {
    const { page } = await codebase(t);
    const plain = await plainLooks(page, [...AROUND_CLI.lit, ...AROUND_CLI.dim]);
    const fitted = await scaleOf(page);
    await clickText(page, 'Command line');
    await atPlace(page, '#codebase/Command line');
    assert.ok((await scaleOf(page)) > fitted, 'the camera is closer');
    await zoomToNames(page);
    await assertLooks(page, plain, AROUND_CLI);
  },
);

/** A wire as the points of its stroke. */
const keyOf = (wire) => wire.path.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ');

void test('all wires of the part in focus show, also those that cross other parts', OPTIONS, async (t) => {
  // The fixture has only wires between neighbours: one use of a file outside the columns crosses the map.
  const snapshot = JSON.parse(snapshotText);
  snapshot.uses.push({
    user: 'Command line',
    part: 'Not on the map',
    file: 'tools/stray.mjs',
    names: ['stray'],
    uses: 1,
    userFiles: ['cli/export.mjs'],
    around: false,
    noInterface: true,
  });
  const world = layoutWorld({ ...snapshot, findings: snapshot.lenses?.structure ?? snapshot.findings });
  const far = world.wires.filter((wire) => !wire.near);
  assert.ok(far.length > 0, 'the fixture has a wire that is not between neighbours');
  const name = far[0].from;
  const own = world.wires.filter((wire) => wire.from === name || wire.to === name);

  const { page } = await codebase(t, { body: JSON.stringify(snapshot) });
  assert.ok(!(await frame(page)).lines.includes(keyOf(far[0])), 'with no focus only neighbour wires show');
  await page.evaluate(
    (next) => {
      location.hash = next;
    },
    `#codebase/${encodeURIComponent(name)}`,
  );
  await settle(page);
  const { lines } = await frame(page);
  for (const wire of own) {
    assert.ok(lines.includes(keyOf(wire)), `the wire from ${wire.from} to ${wire.to} (${wire.file}) shows`);
  }
});

void test('Esc goes from an area to its part and then to the repo', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const fitted = await scaleOf(page);
  await clickText(page, 'Save store');
  await atPlace(page, '#codebase/Saves/Save store');
  const area = await scaleOf(page);
  await page.keyboard.press('Escape');
  await atPlace(page, '#codebase/Saves');
  await settle(page);
  const part = await scaleOf(page);
  assert.ok(part > fitted && part <= area, `repo ${fitted}% < part ${part}% <= area ${area}%`);
  await page.keyboard.press('Escape');
  await atPlace(page, '#codebase');
  await settle(page);
  assert.equal(await scaleOf(page), fitted, 'the repo fits again');
});

void test('a click on a file in focus does not move the camera', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves' });
  await zoomToNames(page);
  const scale = await scaleOf(page);
  const start = await savesAt(page);
  await clickText(page, 'format.mjs');
  assert.equal(await placeOf(page), '#codebase/Saves');
  assert.equal(await scaleOf(page), scale);
  const end = await savesAt(page);
  assert.ok(Math.hypot(end.x - start.x, end.y - start.y) < 3, 'the world stays');
});

for (const [motion, moves] of [
  ['reduce', 'at once'],
  ['no-preference', 'in a glide'],
]) {
  void test(`with motion ${motion} the camera moves to the focus ${moves}`, OPTIONS, async (t) => {
    const { page } = await codebase(t, { motion });
    const fitted = await scaleOf(page);
    await page.evaluate(() => {
      globalThis.scales = [];
      const view = document.querySelector('#view');
      new MutationObserver(() => {
        const label = view.querySelector('output')?.textContent;
        if (label && label !== globalThis.scales.at(-1)) globalThis.scales.push(label);
      }).observe(view, { subtree: true, childList: true, characterData: true });
      location.hash = '#codebase/Saves';
    });
    await sleep(1200);
    const seen = (await page.evaluate(() => globalThis.scales)).filter((one) => Number.parseInt(one, 10) !== fitted);
    assert.ok((await scaleOf(page)) > fitted, 'the camera is closer');
    if (motion === 'reduce') assert.equal(seen.length, 1, `one step: ${seen}`);
    else assert.ok(seen.length > 3, `many steps: ${seen}`);
  });
}

void test('the bar of a part has its sentence, terms and Zoom out', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves' });
  const view = page.locator('#view');
  await view.getByText(/Offers 3 names to 2 parts\.\s*1 of their 2 uses go(es)? around the interface/u).waitFor();
  await view.getByText('Keeps each save of a player on disk.').first().waitFor();
  await view
    .getByText(/Numbers and review/u)
    .first()
    .waitFor();
  const term = view.locator('a[href^="#health/docs/glossary/"]', { hasText: 'Save' });
  assert.equal(await term.first().getAttribute('href'), '#health/docs/glossary/save');
  await view.locator('button, a', { hasText: /^\s*Zoom out\s*$/u }).click();
  await atPlace(page, '#codebase');
});

void test('the bar of a part with no interface says so', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Rendering' });
  const view = page.locator('#view');
  await view.getByText('Draws the level on the canvas.').first().waitFor();
  await view
    .getByText(/no interface/iu)
    .first()
    .waitFor();
  assert.equal(await view.getByText(/Offers \d+ name/u).count(), 0);
});

void test('a direct visit to a part or an area opens in that focus', OPTIONS, async (t) => {
  const { page: repoPage } = await codebase(t);
  const fitted = await scaleOf(repoPage);
  await clickText(repoPage, 'Save store');
  await atPlace(repoPage, '#codebase/Saves/Save store');
  const clicked = await scaleOf(repoPage);
  const { page } = await codebase(t, { hash: '#codebase/Saves/Save%20store' });
  await settle(page);
  assert.ok((await scaleOf(page)) > fitted, 'closer than the repo');
  assert.ok(Math.abs((await scaleOf(page)) - clicked) <= clicked * 0.1, 'as after a click');
  assert.equal(await placeOf(page), '#codebase/Saves/Save store');
});

const CONTRACTS = {
  lit: ['loadSave', 'step', 'clamp', 'store.mjs'],
  dim: ['Save store', 'palette.mjs', 'clamp.mjs', 'settings.mjs'],
};

void test('?layer=interfaces dims the files of no contract and the area labels', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const plain = await plainLooks(page, [...CONTRACTS.lit, ...CONTRACTS.dim]);
  await page.evaluate(() => {
    location.hash = '#codebase?layer=interfaces';
  });
  await settle(page);
  await zoomToNames(page);
  await assertLooks(page, plain, CONTRACTS);
});

void test('the switch Interfaces only sets the layer in the route', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  await page.locator('#view').getByText('Interfaces only').click();
  await page.waitForFunction(() => location.hash.includes('layer=interfaces'));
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
