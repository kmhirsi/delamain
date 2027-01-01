import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../../../../fixtures/architecture-harness.mjs';
import { lensesOf } from '../../../../health/index.mjs';
import { pageRoutes } from '../../../server/webui-routes.mjs';
import { startServer } from '../../../server/webui-server.mjs';
import { onceEach } from './codebase-draw.mjs';
import { layoutWorld } from './codebase-layout.mjs';
import { closeBrowser, launchBrowser } from '../../../../fixtures/browser.mjs';
import { loadPage } from '../../../../fixtures/page-load.mjs';
import { removeLater } from '../../../../fixtures/remove-later.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const FIXTURE = path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'webui');
const VIEWPORT = { width: 1440, height: 900 };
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

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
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
  await closeBrowser(browser);
});

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function recordCanvas() {
  const log = { texts: [], strokes: [], lines: [], inks: [], fills: [] };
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
  const paths = new WeakMap();
  for (const name of ['beginPath', 'moveTo', 'lineTo', 'arcTo']) {
    const real = proto[name];
    proto[name] = function (...args) {
      if (name === 'beginPath') paths.set(this, []);
      else paths.get(this)?.push(args);
      return real.apply(this, args);
    };
  }
  for (const name of ['fill', 'fillRect']) {
    const real = proto[name];
    proto[name] = function (...args) {
      log.fills.push(String(this.fillStyle));
      return real.apply(this, args);
    };
  }
  const stroke = proto.stroke;
  proto.stroke = function (...args) {
    const m = this.getTransform();
    const box = this.canvas.getBoundingClientRect?.();
    const ratio = box?.width ? this.canvas.width / box.width : 1;
    log.strokes.push(Math.round(((this.lineWidth * Math.hypot(m.a, m.b)) / ratio) * 100) / 100);
    log.lines.push((paths.get(this) ?? []).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' '));
    log.inks.push({ colour: String(this.strokeStyle), dashed: this.getLineDash().length > 0 });
    return stroke.apply(this, args);
  };
}

const EDITOR_TEXT = {
  kind: 'text',
  text: 'const a = 1;\n'.repeat(20),
  size: 260,
  hash: 'one',
  encoding: 'utf-8',
  bom: false,
  eol: 'LF',
  mixed: false,
  kept: true,
  readOnly: null,
  tools: { linters: [], formatter: null },
  language: { state: 'none' },
  trust: 'no',
  heavy: false,
};

function editorAnswer(route, body) {
  if (route === '/editor/open') return { path: body.path, ...EDITOR_TEXT };
  if (route === '/editor/state') {
    return { files: body.files.map((file) => ({ path: file, hash: 'one', readOnly: null, editors: [] })) };
  }
  return null;
}

async function open(t, options = {}) {
  const { hash = '#codebase', theme = 'dark', motion = 'reduce', body = snapshotText, history, work = null } = options;
  const { answers = {} } = options;
  const root = tempDir(t, 'webui-codebase-');
  cpSync(FIXTURE, root, { recursive: true });
  if (history) writeHistory(root, history);
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-codebase-home-') });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme, reducedMotion: motion });
  t.after(() => context.close());
  await context.addInitScript(recordCanvas);
  if (work) await context.addInitScript(streamWork, work);
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const reads = [];
  const mapCalls = [];
  const storyCalls = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === '/codebase') reads.push(request.method());
    if (pathname === '/codebase/map') mapCalls.push(request.postDataJSON());
    if (pathname === '/codebase/stories') storyCalls.push(request.postDataJSON());
  });
  await page.route(
    (url) => url.pathname === '/codebase',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body }),
  );
  await page.route(
    (url) => url.pathname.startsWith('/editor/'),
    (route) => {
      const answer = editorAnswer(new URL(route.request().url()).pathname, route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
    },
  );
  for await (const [file, answer] of Object.entries(answers)) {
    await page.route(
      (url) => url.pathname === file,
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }),
    );
  }
  const base = server.url.replace(/\/$/u, '');
  await loadPage(t, page, `${base}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, reads, mapCalls, storyCalls };
}

const LOOK = '#codebase?look=on';
const openFold = (page, id) => page.locator(`#view .cb-box [data-part="${id}"] > summary`).click();
const openLayers = (page) => page.locator('#view summary[aria-label="What the map shows"]').click();

const canvasOf = (page) => page.locator('#view .cb-canvas');
const scaleLabel = (page) => page.locator('#view').getByText(/^\s*\d+\s?%\s*$/u);
const scaleOf = async (page) => Number.parseInt(await scaleLabel(page).first().textContent(), 10);
const settle = async (page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await sleep(150);
};

async function codebase(t, options) {
  const opened = await open(t, options);
  await canvasOf(opened.page).waitFor();
  await opened.page.waitForFunction(() => globalThis.drawn.texts.some((one) => one.text === 'Saves'));
  return opened;
}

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
    globalThis.drawn.inks.length = 0;
    globalThis.drawn.fills.length = 0;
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

async function savesAt(page) {
  const { texts } = await frame(page);
  const found = texts.findLast((one) => one.text === 'Saves');
  assert.ok(found, 'the name of the part Saves is drawn');
  return found;
}

async function fitAt(page, percent) {
  let { width, height } = VIEWPORT;
  for await (const target of Array.from({ length: 40 }, () => percent)) {
    await page.keyboard.press('0');
    await settle(page);
    const now = await scaleOf(page);
    if (now === target) return;
    const factor = Math.abs(percent - now) > 2 ? percent / now : 1;
    const step = Math.sign(percent - now);
    width = Math.round(width * factor) === width ? width + 4 * step : Math.round(width * factor);
    height = Math.round(height * factor) === height ? height + 3 * step : Math.round(height * factor);
    await page.setViewportSize({ width, height });
    await settle(page);
  }
  assert.fail(`the fitted repo never was at ${percent}%, last ${await scaleOf(page)}%`);
}

void test('the nav entry Architecture opens #codebase, with its head and controls', OPTIONS, async (t) => {
  const { page } = await open(t, { hash: '#map' });
  await page
    .getByRole('link', { name: /architecture/iu })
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
  await view.locator('.cb-look').click();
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

const ALWAYS = [/Web UI/u, /Saves/u, /Rendering/u, /Play screen/u];
const FROM_105 = [/loadSave/u, /writeSave/u, /format\.mjs/u, /store\.mjs/u, /Play a level/u];
const OVER_290 = [/file format of a save/u, /3,?111/u, /Some debt/u, /Thinly tested/u];

for (const [percent, level] of [
  [104, 1],
  [106, 2],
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
      [FROM_105, 2],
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
  await fitAt(page, 300);
  assert.match((await frame(page)).text, /\b(node:)?events\b/u);
});

void test('lines keep their width on the screen at every scale', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const widths = [];
  for await (const percent of [160, 260]) {
    await fitAt(page, percent);
    await page.mouse.move(0, 0);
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

const placeOf = (page) => page.evaluate(() => decodeURIComponent(location.hash.split('?')[0]));
const atPlace = (page, want) =>
  page.waitForFunction((hash) => decodeURIComponent(location.hash.split('?')[0]) === hash, want);

async function clickText(page, label) {
  const { texts } = await frame(page);
  const found = texts.findLast((one) => one.text === label);
  assert.ok(found, `${label} is drawn`);
  const box = await canvasOf(page).boundingBox();
  await page.mouse.click(box.x + found.x + 6, box.y + found.y - 3);
  await settle(page);
}

async function zoomToNames(page) {
  const box = await canvasOf(page).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const now = await scaleOf(page);
  await page.mouse.wheel(0, -Math.log(200 / now) / 0.0015);
  await settle(page);
  const scale = await scaleOf(page);
  assert.ok(scale > 145 && scale < 290, `at the level of the names: ${scale}%`);
}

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

async function assertLooks(page, plain, { lit, dim }) {
  const now = await looks(page, [...lit, ...dim]);
  for (const label of lit) assert.equal(now[label], plain[label], `${label} stays lit`);
  for (const label of dim) assert.notEqual(now[label], plain[label], `${label} is dimmed`);
}

async function plainLooks(page, labels) {
  await zoomToNames(page);
  const plain = await looks(page, labels);
  await page.keyboard.press('0');
  await settle(page);
  return plain;
}

const AROUND_CLI = {
  lit: ['Command line', 'loadSave', 'hud.mjs'],
  dim: ['writeSave', 'store.mjs', 'draw.mjs', 'step', 'Helpers'],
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

const go = async (page, hash) => {
  await page.evaluate((next) => {
    location.hash = next;
  }, hash);
  await settle(page);
};

const usesOf = (wires) =>
  [...Map.groupBy(wires, (wire) => `${wire.ends.join()} ${wire.kind}`).values()].map((bundle) =>
    String(onceEach(bundle).reduce((sum, wire) => sum + wire.uses, 0)),
  );

void test('a part in focus shows a bundle for each kind of its uses, with its number', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const world = layoutWorld({ ...snapshot, findings: snapshot.lenses?.structure ?? snapshot.findings });
  const own = world.wires.filter((wire) => wire.kind !== 'outside' && [wire.from, wire.to].includes('Saves'));
  assert.ok(own.length > 0);
  const { page } = await codebase(t);
  const numbers = async () => (await frame(page)).texts.map((one) => one.text).filter((text) => /^\d+$/u.test(text));
  assert.deepEqual(await numbers(), [], 'at rest no wire and no pin has a number');
  await go(page, '#codebase/Saves');
  const seen = await numbers();
  for (const uses of usesOf(own)) {
    assert.ok(seen.includes(uses), `a bundle of ${uses} uses shows: ${seen}`);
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

const viewerOf = (page) => page.locator('dialog.fv');
const filesOf = (page) => page.locator('#files');
const openTab = (page) => filesOf(page).locator('[role="tab"][aria-selected="true"]');
const codeIn = (page) => filesOf(page).locator('.view-line').first();
const hideFiles = (page) => filesOf(page).getByRole('button', { name: 'Hide the files. Nothing is lost' }).click();

void test('a click on a file in focus does not move the camera', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves' });
  await zoomToNames(page);
  const scale = await scaleOf(page);
  const start = await savesAt(page);
  await clickText(page, 'format.mjs');
  await codeIn(page).waitFor();
  await hideFiles(page);
  await filesOf(page).waitFor({ state: 'hidden' });
  await settle(page);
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
    else assert.ok(seen.length > 1, `many steps: ${seen}`);
  });
}

void test('the box of a part has its sentence, its terms and a way out', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves' });
  const view = page.locator('#view');
  await view.getByText(/Offers 3 names to 2 parts\.\s*1 of their 2 uses go(es)? around the interface/u).waitFor();
  await view.getByText('Keeps each save of a player on disk.').first().waitFor();
  await openFold(page, 'terms');
  const term = view.locator('a[href^="#health/docs/glossary/"]', { hasText: 'Save' });
  assert.equal(await term.first().getAttribute('href'), '#health/docs/glossary/save');
  await view.getByRole('link', { name: 'Whole repo (Esc)' }).click();
  await atPlace(page, '#codebase');
});

void test('the box of a part with no interface says so', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Rendering' });
  const view = page.locator('#view');
  await view.getByText('Draws the level on the canvas.').first().waitFor();
  await view
    .locator('.cb-say')
    .getByText(/no interface/iu)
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
  lit: ['loadSave', 'step', 'store.mjs'],
  dim: ['Save store', 'format.mjs'],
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
  await openLayers(page);
  await page.getByRole('switch', { name: 'Interfaces only' }).check();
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

const PANEL_FILE = 'saves/format.mjs';
const PANEL_HASH = `#codebase?file=${PANEL_FILE}`;
const PART_NAMES = ['exportSave', 'loadSave', 'writeSave', 'writeRecord'];
const panelText = (page) => page.locator('#view').innerText();
const planFix = (page) => {
  const view = page.locator('#view');
  const name = /plan a fix/iu;
  return view.getByRole('link', { name }).or(view.getByRole('button', { name }));
};
const issue = (page) =>
  page
    .locator('#view')
    .getByText(/return[- ]statements/iu)
    .first();

function textAfter(text, name) {
  const from = text.indexOf(name);
  assert.ok(from >= 0, `${name} is listed in: ${text}`);
  const rest = text.slice(from + name.length);
  const ends = PART_NAMES.map((other) => rest.indexOf(other)).filter((at) => at >= 0);
  return rest.slice(0, Math.min(rest.length, ...ends));
}

void test('?file= opens the panel of that file with its numbers, issues and Plan a fix', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: PANEL_HASH });
  await issue(page).waitFor();
  await planFix(page).waitFor();
  const text = await panelText(page);
  assert.ok(text.includes('format.mjs'), 'the file');
  for (const label of [
    /lines/iu,
    /issues/iu,
    /coverage/iu,
    /commits/iu,
    /used by/iu,
    /uses/iu,
    /interface/iu,
    /depth/iu,
    /unused exports/iu,
  ]) {
    assert.match(text, label);
  }
  assert.match(text, /3,?111/u);
  assert.match(text, /43\s?%/u);
  assert.match(text, /\b12\b/u, 'the line of the issue');
  assert.doesNotMatch(text, /\d\s?(min|h|hours?|minutes?)\b|to fix\b|time to/iu, 'no time to fix');
});

const codeAnswer = { kind: 'text', path: 'x.mjs', text: 'const a = 1;\n'.repeat(20), lines: 20, size: 260 };

void test('a click on a file opens its code, and the panel of the file is one press away', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves/Save%20store' });
  await settle(page);
  const scale = await scaleOf(page);
  await clickText(page, 'format.mjs');
  await codeIn(page).waitFor();
  assert.equal(await openTab(page).getAttribute('title'), PANEL_FILE);
  assert.equal(await placeOf(page), '#codebase/Saves/Save store', 'the map keeps its place');
  await filesOf(page).getByRole('button', { name: 'Uses and findings of this file' }).click();
  await filesOf(page).getByRole('button', { name: 'About the file' }).click();
  await page.waitForFunction((file) => decodeURIComponent(location.hash).includes(`file=${file}`), PANEL_FILE);
  await issue(page).waitFor();
  await hideFiles(page);
  await settle(page);
  const opened = await savesAt(page);
  await page.locator('#view .cb-panel').getByRole('button', { name: 'Open the code' }).click();
  await codeIn(page).waitFor();
  await hideFiles(page);
  await settle(page);

  await page.locator('#view').getByRole('button', { name: /close/iu }).click();
  await page.waitForFunction(() => !location.hash.includes('file='));
  await settle(page);
  assert.equal(await placeOf(page), '#codebase/Saves/Save store', 'the focus stays');
  assert.equal(await page.locator('#view .cb-panel').count(), 0, 'the panel is gone');
  assert.equal(await scaleOf(page), scale);
  const closed = await savesAt(page);
  assert.ok(Math.hypot(closed.x - opened.x, closed.y - opened.y) < 3, 'the camera does not move');
});

for (const lens of ['', '?lens=stories', '?lens=quality', '?lens=changes', '?lens=security']) {
  void test(`a click on a file opens its code in the lens ${lens || 'Structure'}`, OPTIONS, async (t) => {
    const { page } = await codebase(t, { hash: `#codebase/Saves${lens}` });
    await zoomToNames(page);
    await clickText(page, 'format.mjs');
    await codeIn(page).waitFor();
    assert.equal(await openTab(page).getAttribute('title'), PANEL_FILE);
  });
}

void test(
  'on a branch that is not checked out a click on a file opens its code from that branch',
  OPTIONS,
  async (t) => {
    const body = JSON.stringify({ ...JSON.parse(snapshotText), branch: 'other' });
    const { page } = await codebase(t, {
      hash: '#codebase/Saves/Save%20store',
      body,
      answers: { '/pet/file': codeAnswer },
    });
    const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/pet/file');
    await clickText(page, 'format.mjs');
    assert.deepEqual(Object.fromEntries(new URL((await asked).url()).searchParams), {
      path: 'saves/format.mjs',
      branch: 'other',
    });
    await viewerOf(page).waitFor();
  },
);

void test('the box of a part has its names with who takes them, and its numbers', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase/Saves' });
  await openFold(page, 'offers');
  await page.locator('#view').getByText('loadSave').first().waitFor();
  const text = await panelText(page);
  assert.match(textAfter(text, 'loadSave'), /Command line/u);
  assert.doesNotMatch(textAfter(text, 'loadSave'), /\baround\b/iu);
  assert.match(textAfter(text, 'writeRecord'), /around/iu);
  assert.match(text, /Web UI/u);
  await openFold(page, 'numbers');
  await page.locator('#view').getByText('Names offered').waitFor();
  const numbers = await panelText(page);
  for (const label of [/offered/iu, /used/iu, /rel(y|ies)/iu, /through/iu, /commits/iu]) {
    assert.match(numbers, label);
  }
  assert.match(numbers, /offered\D{0,12}\b3\b|\b3\b[^\d\n]{0,12}offered/iu, 'three names offered');
});

void test('Plan a fix opens Plan with the place, the findings and the skill, and no ticket', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: PANEL_HASH });
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
  });
  await planFix(page).click();
  await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
  await page.locator('#view[data-view="plan"] textarea').first().waitFor();
  await sleep(2000);
  const seed = await page.evaluate(() =>
    [...document.querySelectorAll('#view input, #view textarea')].map((el) => el.value).join('\n'),
  );
  assert.ok(seed.includes('Saves › Save store'), `the part and area in: ${seed}`);
  assert.ok(seed.includes('improve-codebase-architecture'), `the skill in: ${seed}`);
  assert.match(seed, /return[- ]statements/iu);
  assert.deepEqual(
    posts.filter((p) => ['/plan/publish', '/ticket/quick', '/action'].includes(p)),
    [],
  );
});

const lens = () => import('./codebase-lens.mjs');
const idOf = (snapshot, prefix) => structureOf(snapshot).find((one) => one.id?.startsWith(prefix)).id;
const structureOf = (snapshot) => snapshot.lenses?.structure ?? snapshot.findings;
const findingText = (snapshot, id) => structureOf(snapshot).find((one) => one.id?.startsWith(id)).text;
const shown = (page, text) => page.locator('#view').getByText(text).locator('visible=true');

const rowOf = (page, text) => page.locator('#view .cb-findings li').filter({ hasText: text }).locator('visible=true');

const rowNumber = async (page, text) => Number(await rowOf(page, text).first().locator('.cb-n').innerText());

void test('with no focus the box has the sentence on how modular the repo is', OPTIONS, async (t) => {
  const { modularSentence } = await lens();
  const sentence = modularSentence(JSON.parse(snapshotText));
  const { page } = await codebase(t, { hash: LOOK });
  await shown(page, sentence).first().waitFor();
  await page.evaluate(() => {
    location.hash = '#codebase/Saves';
  });
  await settle(page);
  assert.equal(await shown(page, sentence).count(), 0, 'a part in focus has its own box');
});

void test('the findings are a list over the map, in the order of the spec, with numbers', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const { page } = await codebase(t, { hash: LOOK });
  const canvas = await canvasOf(page).boundingBox();
  const tops = [];
  for await (const id of ['around:', 'no-interface:', 'unused:', 'cycle:', 'scattered:']) {
    const text = findingText(snapshot, id);
    const row = rowOf(page, text).first();
    await row.waitFor();
    const box = await row.boundingBox();
    assert.ok(box.x + box.width < canvas.x + canvas.width / 2, `${id} is at the left, over the map`);
    tops.push(box.y);
    assert.ok((await rowNumber(page, text)) > 0, `${id} has a number`);
  }
  assert.deepEqual(
    tops,
    tops.toSorted((a, b) => a - b),
    'the worst first',
  );
});

void test(
  'the findings are in groups by kind, a row opens with its sentence and Plan a fix, and a filter',
  OPTIONS,
  async (t) => {
    const snapshot = JSON.parse(snapshotText);
    const around = findingText(snapshot, 'around:');
    const { page } = await codebase(t, { hash: LOOK });
    const list = page.locator('#view .cb-findings');
    const group = list.locator('.cb-group', { hasText: 'Uses around an interface' });
    await group.waitFor();
    assert.equal(await group.getAttribute('aria-expanded'), 'true', 'a short list has every group open');
    assert.ok((await list.locator('.cb-group', { hasText: 'Cycles' }).count()) > 0, 'the cycles are a group');
    assert.ok(
      (await list.getByText(/^A part reaches into another past its interface/u).count()) > 0,
      'what the kind is',
    );
    const row = rowOf(page, around).first();
    assert.equal(await row.locator('.cb-finding-detail').count(), 0, 'a row is shut at first');
    await row.locator('.cb-finding').click();
    const opened = rowOf(page, around).first();
    await opened.locator('.cb-finding-detail').waitFor();
    assert.ok(await opened.getByText(around).isVisible(), 'the sentence shows');
    const plan = await opened.getByRole('link', { name: 'Plan a fix' }).getAttribute('href');
    assert.ok(plan.startsWith('#plan?'), plan);
    const seed = new URLSearchParams(plan.slice(plan.indexOf('?')));
    assert.ok(seed.get('issues').includes(around), 'the seed has the finding');
    assert.equal(seed.get('skill'), 'improve-codebase-architecture');
    assert.ok(await opened.getByRole('button', { name: 'Copy the fix for an agent' }).isVisible());
    await page.evaluate(() => {
      location.hash = '#codebase?look=on';
    });
    await settle(page);
    await rowOf(page, around).first().locator('.cb-finding-detail').waitFor();
    const all = await list.locator('.cb-finding').count();
    await list.locator('.cb-filter').fill('no such word at all');
    await list.getByText('No finding matches.').waitFor();
    await list.locator('.cb-filter').fill('');
    await rowOf(page, around).first().waitFor();
    assert.equal(await list.locator('.cb-finding').count(), all);
    await group.click();
    assert.equal(await rowOf(page, around).count(), 0, 'a shut group has no row');
  },
);

void test('the list of a part in focus has only its findings, with the same numbers', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const around = findingText(snapshot, 'around:');
  const { page } = await codebase(t, { hash: LOOK });
  await rowOf(page, around).first().waitFor();
  const number = await rowNumber(page, around);
  await page.evaluate(() => {
    location.hash = '#codebase/Saves';
  });
  await settle(page);
  await rowOf(page, around).first().waitFor();
  assert.equal(await rowNumber(page, around), number);
  assert.equal(await rowOf(page, findingText(snapshot, 'cycle:')).count(), 0);
  assert.equal(await rowOf(page, findingText(snapshot, 'scattered:')).count(), 0);
});

for (const [id, place] of [
  ['around:', '#codebase/Saves'],
  ['scattered:', '#codebase/Web UI/Settings'],
]) {
  void test(`a click on the row of ${id} focuses ${place}`, OPTIONS, async (t) => {
    const { page } = await codebase(t, { hash: LOOK });
    const fitted = await scaleOf(page);
    await rowOf(page, findingText(JSON.parse(snapshotText), id))
      .first()
      .click();
    await atPlace(page, place);
    await settle(page);
    assert.ok((await scaleOf(page)) > fitted, 'the camera is closer');
  });
}

function recordShapes() {
  const shapes = { rects: {}, circles: {}, texts: {}, strokes: {} };
  globalThis.shapes = shapes;
  const proto = CanvasRenderingContext2D.prototype;
  const last = new WeakMap();
  const points = new WeakMap();
  const wrap = (name, note) => {
    const real = proto[name];
    proto[name] = function (...args) {
      note(this, args);
      return real.apply(this, args);
    };
  };
  wrap('beginPath', (ctx) => {
    last.delete(ctx);
    points.set(ctx, []);
  });
  wrap('roundRect', (ctx, [x, y, w, h]) => last.set(ctx, ['rects', [x, y, w, h].map(Math.round).join(',')]));
  wrap('arc', (ctx, [x, y]) => last.set(ctx, ['circles', `${Math.round(x)},${Math.round(y)}`]));
  for (const name of ['moveTo', 'lineTo', 'arcTo']) {
    wrap(name, (ctx, [x, y]) => points.get(ctx)?.push(`${Math.round(x)},${Math.round(y)}`));
  }
  wrap('fill', (ctx) => {
    const found = last.get(ctx);
    if (found) shapes[found[0]][found[1]] = String(ctx.fillStyle);
  });
  wrap('fillText', (ctx, [value, x, y]) => {
    shapes.texts[`${Math.round(x)},${Math.round(y - 3)}`] = String(value);
  });
  wrap('stroke', (ctx) => {
    const m = ctx.getTransform();
    const box = ctx.canvas.getBoundingClientRect();
    const ratio = ctx.canvas.width / box.width;
    shapes.strokes[(points.get(ctx) ?? []).join(' ')] = { a: m.a / ratio, e: m.e / ratio, f: m.f / ratio };
  });
}

async function shapesOf(t, options) {
  const { page } = await codebase(t, options);
  await page.evaluate(recordShapes);
  await frame(page);
  return { page, shapes: await page.evaluate(() => globalThis.shapes) };
}

const worldOf = (snapshot) => layoutWorld({ ...snapshot, findings: structureOf(snapshot) });

void test('the pins have the numbers of the list and the colour of their severity', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  for (const list of [snapshot.findings, structureOf(snapshot)]) {
    list.find((one) => one.id?.startsWith('around:')).severity = 'error';
  }
  const { page, shapes } = await shapesOf(t, { hash: LOOK, body: JSON.stringify(snapshot) });
  const pins = Object.entries(shapes.circles).map(([at, fill]) => ({ n: Number(shapes.texts[at]), fill }));
  assert.ok(pins.length > 1, 'pins are drawn');
  const numbers = new Set();
  const byId = {};
  for await (const id of ['around:', 'no-interface:', 'unused:', 'cycle:', 'scattered:']) {
    const text = findingText(snapshot, id);
    await rowOf(page, text).first().waitFor();
    byId[id] = await rowNumber(page, text);
    numbers.add(byId[id]);
  }
  for (const id of ['around:', 'no-interface:']) {
    assert.ok(
      pins.some((pin) => pin.n === byId[id]),
      `a pin ${byId[id]} for ${id}`,
    );
  }
  const fillOf = (id) => pins.find((pin) => pin.n === byId[id]).fill;
  assert.notEqual(fillOf('around:'), fillOf('no-interface:'), 'an error and a warning differ');
});

void test('no file has a state tint in the Structure lens', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const { shapes } = await shapesOf(t);
  const files = worldOf(snapshot)
    .parts.flatMap((part) => part.areas.flatMap((area) => area.files))
    .filter((file) => !file.interface && file.lines <= 800);
  const fills = files.map(
    ({ rect }) => shapes.rects[[rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',')],
  );
  assert.ok(fills.every(Boolean), 'each file block is filled');
  assert.equal(new Set(fills).size, 1, `one plain tint: ${[...new Set(fills)]}`);
});

const AMBER = '#d29922';

const queryOf = (page) =>
  page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] ?? '')));

function withStory(id, name, steps) {
  const snapshot = JSON.parse(snapshotText);
  snapshot.stories.push({
    id,
    name,
    text: `About ${name}.`,
    surface: 'In the Web UI',
    part: 'Web UI',
    hasPath: true,
    steps: steps.map((step, at) => ({ n: at + 1, name: null, frame: null, broken: false, reach: 'first', ...step })),
  });
  return JSON.stringify(snapshot);
}

const IN_SAVES = [
  { text: 'The record is read.', file: 'saves/index.mjs', part: 'Saves' },
  { text: 'The record is stored.', file: 'saves/store.mjs', part: 'Saves', reach: 'interface' },
];

async function placesOf(page, labels) {
  await page.keyboard.press('0');
  await settle(page);
  const scale = (await scaleOf(page)) / 100;
  const { texts } = await frame(page);
  const at = (label) => texts.findLast((one) => one.text === label);
  const saves = at('Saves');
  return labels.map((label) => {
    const one = at(label);
    assert.ok(one, `${label} is drawn`);
    return { x: (one.x - saves.x) / scale, y: (one.y - saves.y) / scale };
  });
}

async function viewText(page, wanted) {
  const view = page.locator('#view');
  await view.getByText(wanted).filter({ visible: true }).first().waitFor();
  return view.innerText();
}

void test('pointing at a story draws its path and moves no camera', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const plain = await frame(page);
  const at = plain.texts.findLast((one) => one.text === 'Play a level');
  assert.ok(at, 'the tag of the story is drawn');
  const scale = await scaleOf(page);
  const saves = plain.texts.findLast((one) => one.text === 'Saves');
  const hash = await page.evaluate(() => location.hash);
  const box = await canvasOf(page).boundingBox();
  await page.evaluate(() => {
    globalThis.drawn.texts.length = 0;
    globalThis.drawn.strokes.length = 0;
  });
  await page.mouse.move(box.x + at.x + 6, box.y + at.y - 3);
  await settle(page);
  const hovered = await page.evaluate(() => globalThis.drawn);
  const now = hovered.texts.findLast((one) => one.text === 'Saves');
  assert.ok(now, 'the map is drawn again');
  assert.ok(Math.hypot(now.x - saves.x, now.y - saves.y) < 1, 'the world stays');
  assert.equal(await scaleOf(page), scale);
  assert.equal(await page.evaluate(() => location.hash), hash);
  const plainRedraws = plain.texts.filter((one) => one.text === 'Saves').length;
  const redraws = hovered.texts.filter((one) => one.text === 'Saves').length;
  assert.ok(hovered.strokes.length / redraws > plain.strokes.length / plainRedraws, 'the path is drawn over the map');
});

void test('a click on a story sets the lens and the story, and fits its path', OPTIONS, async (t) => {
  const { page } = await codebase(t, { body: withStory('read-a-record', 'Read a record', IN_SAVES) });
  const fitted = await scaleOf(page);
  await clickText(page, 'Read a record');
  await page.waitForFunction(() => location.hash.includes('story='));
  const query = await queryOf(page);
  assert.equal(query.lens, 'stories');
  assert.equal(query.story, 'read-a-record');
  await settle(page);
  assert.ok((await scaleOf(page)) > fitted, 'the camera fits the part of the path');
});

void test('a direct visit to a traced story dims what is no part of its path', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const lit = ['Web UI', 'Saves'];
  const dim = ['Helpers', 'Command line'];
  const plain = await looks(page, [...lit, ...dim]);
  await go(page, '#codebase?lens=stories&story=save-a-game');
  await page.keyboard.press('0');
  await settle(page);
  await assertLooks(page, plain, { lit, dim });
});

void test('nothing moves between Structure and Stories', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const labels = ['Web UI', 'Rendering', 'Physics', 'Helpers', 'Command line'];
  const structure = await placesOf(page, labels);
  await go(page, '#codebase?lens=stories&story=play-a-level');
  const stories = await placesOf(page, labels);
  stories.forEach((place, i) => {
    const away = Math.hypot(place.x - structure[i].x, place.y - structure[i].y);
    assert.ok(away < 8, `${labels[i]} moved by ${away}`);
  });
});

void test('a step with no clear contract is amber and dashed, a clear one is not', OPTIONS, async (t) => {
  const { page } = await codebase(t, { body: withStory('read-a-record', 'Read a record', IN_SAVES) });
  const amber = async (hash) => {
    await go(page, hash);
    await page.keyboard.press('0');
    await settle(page);
    const { inks, texts } = await frame(page);
    const redraws = texts.filter((one) => one.text === 'Saves').length;
    return inks.filter((one) => one.dashed && one.colour === AMBER).length / redraws;
  };
  const none = await amber('#codebase?lens=stories&look=on');
  assert.equal(await amber('#codebase?lens=stories&story=read-a-record'), none, 'a clear path adds none');
  assert.ok((await amber('#codebase?lens=stories&story=play-a-level')) > none, 'a part with no interface');
  assert.ok((await amber('#codebase?lens=stories&story=save-a-game')) > none, 'around an interface');
});

void test('the list has the steps in order, with their part, file, frame and what is unclear', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase?lens=stories&story=play-a-level' });
  const text = await viewText(page, 'The score shows.');
  const order = ['The player presses Play.', 'The level is drawn.', 'The score shows.'].map((one) => text.indexOf(one));
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], `in the order of the doc: ${order}`);
  for (const wanted of ['play.mjs', 'draw.mjs', 'Rendering', 'The play screen with the Play button']) {
    assert.ok(text.includes(wanted), wanted);
  }
  assert.match(text, /no interface/iu);
});

void test('a plumbing step says it has no frame, and a step around an interface says so', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase?lens=stories&story=save-a-game' });
  const text = await viewText(page, 'The save is written.');
  assert.ok(text.includes('The Save button'), 'the frame of the front step');
  const plumbing = text.slice(text.indexOf('The save is written.'));
  assert.match(plumbing, /plumbing|no frame/iu);
  assert.match(plumbing, /around/iu);
});

void test('the list says the name a step goes through and a cycle', OPTIONS, async (t) => {
  const body = withStory('turn-a-world', 'Turn a world', [
    { text: 'The world is drawn.', file: 'rendering/draw.mjs', part: 'Rendering' },
    { text: 'The world is bounded.', file: 'physics/index.mjs', part: 'Physics', name: 'bounds', reach: 'cycle' },
  ]);
  const { page } = await codebase(t, { body, hash: '#codebase?lens=stories&story=turn-a-world' });
  const text = await viewText(page, 'The world is bounded.');
  const last = text.slice(text.indexOf('The world is bounded.'));
  assert.match(last, /\bbounds\b/u);
  assert.match(last, /cycle/iu);
});

void test('the box of Stories with no story counts paths and unclear contracts', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase?lens=stories&look=on' });
  const text = await viewText(page, /not clear|unclear/iu);
  assert.match(text, /\b(2|two)\b[^\n]*path/iu);
  assert.match(text, /\b(2|two)\b[^\n]*(not clear|unclear)|(not clear|unclear)[^\n]*\b(2|two)\b/iu);
  assert.ok(text.includes('Share a save'), 'the list has the story with no path');
});

async function snapshotWith(t, change) {
  const made = makeArchitectureRepo();
  t.after(() => made.cleanup());
  change(path.join(made.root, 'docs', 'MAP.md'));
  git(made.root, 'commit', '-q', '--no-verify', '-a', '-m', 'The map of the test');
  const routes = pageRoutes({ root: made.root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/codebase`);
  const text = await answer.text();
  server.closeAllConnections();
  server.close();
  return text;
}

const noMap = (t) => snapshotWith(t, (file) => rmSync(file));

const proposes = (page) =>
  page.route(
    (url) => url.pathname === '/codebase/map',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ diff: '+## Proposed part', cost: 0.42 }),
      }),
  );

const action = (page, name) => page.locator('#view').getByRole('button', { name });
const WRITE = /^\s*Write the map\s*$/u;
const UPDATE = /^\s*Update the map\s*$/u;
const SHARDS = /^\s*Write the map in shards\s*$/u;

async function emptyState(t) {
  const opened = await open(t, { body: await noMap(t) });
  await proposes(opened.page);
  await action(opened.page, WRITE).waitFor();
  return opened;
}

void test('with no map doc the view shows the top folders and Write the map', OPTIONS, async (t) => {
  const { page, mapCalls } = await emptyState(t);
  await page.waitForFunction(() =>
    ['webui', 'saves', 'rendering'].every((name) => globalThis.drawn.texts.some((one) => one.text === name)),
  );
  assert.equal(await action(page, WRITE).count(), 1);
  assert.equal(await action(page, UPDATE).count(), 0);
  await settle(page);
  assert.deepEqual(mapCalls, [], 'no map call without a click');
});

void test('Write the map shows the cost and the diff; discard writes nothing', OPTIONS, async (t) => {
  const { page, mapCalls } = await emptyState(t);
  await action(page, WRITE).click();
  await page.getByText('Proposed part').first().waitFor();
  await page.getByText(/0\.42/u).first().waitFor();
  assert.deepEqual(mapCalls, [{ mode: 'first', dryRun: true }]);
  await page.getByRole('button', { name: /discard/iu }).click();
  await settle(page);
  assert.equal(mapCalls.length, 1);
  assert.equal(await page.getByText('Proposed part').filter({ visible: true }).count(), 0);
});

void test('Write the map in shards sends the shards way', OPTIONS, async (t) => {
  const { page, mapCalls } = await emptyState(t);
  await action(page, SHARDS).click();
  await page.getByText('Proposed part').first().waitFor();
  assert.deepEqual(mapCalls, [{ mode: 'first', dryRun: true, way: 'shards' }]);
});

void test('accepting the proposed map asks the server to write it', OPTIONS, async (t) => {
  const { page, mapCalls } = await emptyState(t);
  await action(page, WRITE).click();
  await page.getByText('Proposed part').first().waitFor();
  const written = page.waitForRequest((request) => request.postDataJSON()?.dryRun === false);
  await page.getByRole('button', { name: /accept/iu }).click();
  await written;
  assert.deepEqual(mapCalls.at(-1), { mode: 'first', dryRun: false });
});

const askBox = (page) => page.locator('.talk-input').filter({ visible: true }).first();

void test(
  'files not on the map give the finding Update the map, which writes the ask in a new chat',
  OPTIONS,
  async (t) => {
    const { page, mapCalls } = await codebase(t, { hash: LOOK });
    await proposes(page);
    await action(page, UPDATE).first().waitFor();
    assert.equal(await action(page, WRITE).count(), 0);
    await action(page, UPDATE).first().click();
    await askBox(page).waitFor();
    assert.match(await askBox(page).inputValue(), /^Update the architecture map \(docs\/MAP\.md\) for this finding/u);
    assert.equal(await page.locator('.talk-you').count(), 0, 'the ask waits for Enter');
    await settle(page);
    assert.deepEqual(mapCalls, [], 'no run starts beside the chat');
  },
);

void test('a map that names a gone file has Update the map', OPTIONS, async (t) => {
  const body = await snapshotWith(t, (file) => {
    const map = readFileSync(file, 'utf8');
    writeFileSync(file, map.replace('`cli/export.mjs`', '`cli/export.mjs`, `cli/gone.mjs`, `tools/stray.mjs`'));
  });
  const { page } = await codebase(t, { hash: LOOK, body });
  await action(page, UPDATE).first().waitFor();
});

const drafts = (page) =>
  page.route(
    (url) => url.pathname === '/codebase/stories',
    (route) => {
      const { dryRun, remark } = route.request().postDataJSON();
      const diff = remark ? '+## Story: Change the settings' : '+## Story: Save a game';
      const answer = dryRun ? { diff, cost: 0.3, notes: 'The save step is a guess.' } : {};
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
    },
  );

const WRITE_STORIES = /^\s*Write the stories\s*$/u;
const UPDATE_STORIES = /^\s*Update the stories\s*$/u;

async function noStories(t) {
  const body = await snapshotWith(t, (file) => rmSync(path.join(path.dirname(file), 'STORIES.md')));
  const opened = await open(t, { body });
  await drafts(opened.page);
  await action(opened.page, WRITE_STORIES).first().waitFor();
  return opened;
}

void test('with no stories the view offers Write the stories, which asks only on a click', OPTIONS, async (t) => {
  const { page, storyCalls, mapCalls } = await noStories(t);
  assert.equal(await action(page, WRITE).count(), 0);
  assert.equal(await action(page, UPDATE_STORIES).count(), 0, 'nothing to update yet');
  await settle(page);
  assert.deepEqual(storyCalls, []);
  await action(page, WRITE_STORIES).first().click();
  await page.getByText('Story: Save a game').first().waitFor();
  await page
    .getByText(/The save step is a guess/u)
    .first()
    .waitFor();
  await page.getByText(/0\.30/u).first().waitFor();
  assert.deepEqual(storyCalls, [{ mode: 'first', dryRun: true }]);
  assert.deepEqual(mapCalls, []);
});

void test('a remark asks the agent for changes to the draft, and Accept writes it', OPTIONS, async (t) => {
  const { page, storyCalls } = await noStories(t);
  await action(page, WRITE_STORIES).first().click();
  await page.getByText('Story: Save a game').first().waitFor();
  const ask = action(page, /^\s*Ask for changes\s*$/u);
  assert.equal(await ask.isDisabled(), true, 'no remark, no ask');
  await page.getByLabel('Ask the agent for changes').fill('Add a story for the settings.');
  await ask.click();
  await page.getByText('Story: Change the settings').first().waitFor();
  assert.deepEqual(storyCalls.at(-1), { mode: 'first', dryRun: true, remark: 'Add a story for the settings.' });
  await page.getByRole('button', { name: /accept/iu }).click();
  await page
    .getByText(/docs\/STORIES\.md is written/u)
    .first()
    .waitFor();
  assert.deepEqual(storyCalls.at(-1), { mode: 'first', dryRun: false });
});

void test('a story finding gives Update the stories', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const one = snapshot.findings[0];
  snapshot.findings.push({ ...one, id: 'surface-no-story:extra', kind: 'surface-no-story' });
  const { page, storyCalls } = await codebase(t, { hash: LOOK, body: JSON.stringify(snapshot) });
  await drafts(page);
  assert.equal(await action(page, WRITE_STORIES).count(), 0, 'the stories exist');
  await action(page, UPDATE_STORIES).first().click();
  await askBox(page).waitFor();
  assert.match(await askBox(page).inputValue(), /^Update the stories \(docs\/STORIES\.md\)/u);
  await settle(page);
  assert.deepEqual(storyCalls, [], 'no run starts beside the chat');
});

const chatDraft = (title, name, drawn) => {
  const draft = { id: 'toolu_draft', thread: 't1', view: 'codebase', title, state: 'open', files: [], facts: [] };
  return {
    '/pet/drafts': { drafts: [draft] },
    '/pet/draft': { ...draft, preview: { name, drawn } },
  };
};

void test('a draft from the chat is alone in the box of the map, with its marks on the canvas', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const part = snapshot.parts[0].name;
  const changes = { file: 'docs/MAP.md', parts: { [part]: 'new' }, areas: {}, removed: [] };
  const answers = chatDraft('Add a part', 'map', { ...snapshot, changes });
  const { page, mapCalls } = await open(t, { answers });
  await visibleText(page, 'Draft: Add a part').waitFor();
  await page.waitForFunction(() => globalThis.drawn.texts.some((one) => one.text === 'New part'));
  const box = page.locator('#view .cb-box');
  assert.equal(await box.locator('[data-draft="accept"]').count(), 1);
  assert.equal(await box.locator('[data-draft="discard"]').count(), 1);
  assert.equal(await box.getByText('To look at').count(), 0, 'the findings of the repo are not part of a draft');
  assert.deepEqual(mapCalls, []);
});

const answering = (page, file, answer) =>
  page.route(
    (url) => url.pathname === file,
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }),
  );

const visibleText = (page, text) => page.getByText(text).filter({ visible: true }).first();

void test(
  'a map draft marks the new part on the canvas, lists the removed one, and keeps the text behind a toggle',
  OPTIONS,
  async (t) => {
    const snapshot = JSON.parse(snapshotText);
    const part = snapshot.parts[0].name;
    const changes = {
      file: 'docs/MAP.md',
      parts: { [part]: 'new' },
      areas: {},
      removed: [{ name: 'Old tools', purpose: 'Scripts nobody runs' }],
    };
    const { page } = await open(t, { body: await noMap(t) });
    await answering(page, '/codebase/map', { diff: '+## Proposed part', cost: 0.42, draft: { ...snapshot, changes } });
    await action(page, WRITE).click();
    await visibleText(page, 'Draft of the map').waitFor();
    await visibleText(page, '1 new').waitFor();
    await visibleText(page, 'Old tools').waitFor();
    await page.waitForFunction(() => globalThis.drawn.texts.some((one) => one.text === 'New part'));
    assert.equal(
      await page.getByText('Proposed part').filter({ visible: true }).count(),
      0,
      'the text waits behind the toggle',
    );
    await page.getByText('Show as text').click();
    await visibleText(page, 'Proposed part').waitFor();
  },
);

void test('a stories draft opens the Stories lens with a chip on each story and step', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const [first, ...rest] = snapshot.stories;
  const stories = {
    [first.id]: { mark: 'changed', steps: first.steps.map((_, at) => (at === 0 ? 'changed' : 'same')), dropped: 0 },
    ...Object.fromEntries(
      rest.map((story) => [story.id, { mark: 'new', steps: story.steps.map(() => 'new'), dropped: 0 }]),
    ),
  };
  const removed = [{ id: 'old-story', name: 'Print a save', surface: 'cli', text: 'Gone now.', steps: [] }];
  snapshot.findings.push({ ...snapshot.findings[0], id: 'surface-no-story:extra', kind: 'surface-no-story' });
  const drawn = { ...snapshot, changes: { file: 'docs/STORIES.md', stories, removed } };
  const { page } = await open(t, { answers: chatDraft('New stories', 'stories', drawn) });
  await page.waitForFunction(() => /lens=stories/u.test(location.hash));
  await visibleText(page, 'Draft: New stories').waitFor();
  await page.locator('.cb-side .cb-story-name button').filter({ hasText: first.name }).first().click();
  await visibleText(page, 'Words changed').waitFor();
  await visibleText(page, 'Print a save').waitFor();
  assert.ok((await page.locator('.cb-side .chip').filter({ hasText: /^New$/u }).count()) >= rest.length);
});

const QUALITY = '#codebase?lens=quality';
const QUALITY_LOOK = `${QUALITY}&look=on`;
const historyFile = (root) => path.join(root, '.claude', 'swarm', 'quality.jsonl');

function writeHistory(root, records) {
  mkdirSync(path.dirname(historyFile(root)), { recursive: true });
  writeFileSync(historyFile(root), records.map((record) => `${JSON.stringify(record)}\n`).join(''));
}

const issuesOf = (count) =>
  Array.from({ length: count }, (_, n) => ({ check: 'method-complexity', line: 80 + n, value: 29, threshold: 17 }));

function qualitySnapshot(states = {}, lines = {}) {
  const snapshot = JSON.parse(snapshotText);
  for (const file of snapshot.files) file.lines = lines[file.path] ?? file.lines;
  const rows = snapshot.files.map((file) => ({
    file: file.path,
    lines: file.lines,
    grade: 'A',
    coverage: 0.93,
    issues: [],
    churn: 0,
    ...states[file.path],
  }));
  snapshot.fileStates = Object.fromEntries(rows.map(({ file, ...state }) => [file, state]));
  snapshot.lenses = { ...snapshot.lenses, quality: lensesOf(snapshot, { records: [{ files: rows }] }).quality };
  return snapshot;
}

const DEBT = {
  'saves/format.mjs': { grade: 'D', issues: issuesOf(2), churn: 20 },
  'saves/store.mjs': { grade: 'F', issues: issuesOf(1) },
  'webui/play.mjs': { grade: 'C', coverage: 0.31, churn: 20 },
};

const toldBy = (page) =>
  page.evaluate(() => {
    const view = document.querySelector('#view');
    const named = [...view.querySelectorAll('[aria-label], [title]')].flatMap((el) =>
      el.checkVisibility() ? [el.getAttribute('aria-label'), el.getAttribute('title')] : [],
    );
    return [view.innerText, ...named.filter(Boolean)].join('\n');
  });

const lensQuery = (page) => page.waitForFunction(() => /^#codebase\b[^?]*\?(.*&)?lens=quality\b/u.test(location.hash));

void test('#health/quality lands on the Code quality lens of Codebase', OPTIONS, async (t) => {
  const { page } = await open(t, { hash: '#health/quality' });
  await lensQuery(page);
  await canvasOf(page).waitFor();
  assert.equal(await page.locator('#view').getAttribute('data-view'), 'codebase');
});

void test('a change of the hash to #health/quality redirects too', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  await page.evaluate(() => {
    location.hash = '#health/quality';
  });
  await lensQuery(page);
});

void test('the lens switch has Code quality, which sets ?lens=quality', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  await page
    .locator('#view')
    .getByRole('button', { name: /code quality/iu })
    .or(page.locator('#view').getByRole('link', { name: /code quality/iu }))
    .click();
  await lensQuery(page);
});

for (const theme of ['dark', 'light']) {
  void test(`in Code quality each file has the tint of its state (${theme})`, OPTIONS, async (t) => {
    const snapshot = qualitySnapshot({
      'saves/format.mjs': { grade: 'D', issues: issuesOf(1) },
      'saves/store.mjs': { grade: 'F', issues: issuesOf(1) },
      'webui/play.mjs': { grade: 'C' },
      'rendering/draw.mjs': { grade: 'B' },
    });
    const { shapes } = await shapesOf(t, { hash: QUALITY, theme, body: JSON.stringify(snapshot) });
    const files = worldOf(snapshot).parts.flatMap((part) => part.areas.flatMap((area) => area.files));
    const fillOf = (file) => {
      const { rect } = files.find((one) => one.path === file);
      const fill = shapes.rects[[rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',')];
      assert.ok(fill, `${file} is filled where Structure has it`);
      return fill;
    };
    assert.equal(fillOf('saves/format.mjs'), fillOf('saves/store.mjs'), 'Needs work');
    assert.equal(fillOf('webui/hud.mjs'), fillOf('rendering/draw.mjs'), 'Healthy');
    assert.equal(
      new Set(['saves/format.mjs', 'webui/play.mjs', 'webui/hud.mjs'].map(fillOf)).size,
      3,
      'three states, three tints',
    );
  });
}

void test('a part in focus has a health bar with the share of its lines in each state', OPTIONS, async (t) => {
  const snapshot = qualitySnapshot(
    { 'saves/format.mjs': { grade: 'D', issues: issuesOf(1) }, 'saves/store.mjs': { grade: 'C' } },
    { 'saves/format.mjs': 1700, 'saves/store.mjs': 2900, 'saves/index.mjs': 5400 },
  );
  const { page } = await codebase(t, { hash: '#codebase/Saves?lens=quality', body: JSON.stringify(snapshot) });
  await settle(page);
  const told = await toldBy(page);
  for (const share of [17, 29, 54]) {
    assert.match(told, new RegExp(`(?<!\\d)${share}\\s?%`, 'u'), `${share}% in: ${told}`);
  }
});

void test('with no focus the box has the issues, the files that need work and the health bar', OPTIONS, async (t) => {
  const { modularSentence } = await lens();
  const snapshot = qualitySnapshot(DEBT);
  const { page } = await codebase(t, { hash: QUALITY_LOOK, body: JSON.stringify(snapshot) });
  await settle(page);
  const told = await toldBy(page);
  assert.match(told, /\b3 issues\b/iu);
  assert.match(told, /\b2\b[^.\n]{0,20}\bneeds? work\b|\bneeds? work\b\D{0,10}\b2\b/iu, 'two files need work');
  assert.match(told, /\d\s?%/u, 'the shares of the health bar');
  assert.equal(await shown(page, modularSentence(snapshot)).count(), 0, 'no Structure sentence');
});

void test('the quality findings are a numbered list over the map, in the order of the spec', OPTIONS, async (t) => {
  const snapshot = qualitySnapshot(DEBT);
  const found = snapshot.lenses.quality;
  const kinds = ['fix-first', 'needs-work', 'thinly-tested', 'thin-module', 'unused-exports'];
  const firsts = kinds.map((kind) => found.find((one) => one.kind === kind)).filter(Boolean);
  assert.ok(firsts.length >= 3, `the fixture has findings: ${found.map((one) => one.kind)}`);
  const { page } = await codebase(t, { hash: QUALITY_LOOK, body: JSON.stringify(snapshot) });
  const canvas = await canvasOf(page).boundingBox();
  const tops = [];
  for await (const { kind, text } of firsts) {
    const row = rowOf(page, text).first();
    await row.waitFor();
    const box = await row.boundingBox();
    assert.ok(box.x + box.width < canvas.x + canvas.width / 2, `${kind} is at the left, over the map`);
    tops.push(box.y);
    assert.ok((await rowNumber(page, text)) > 0, `${kind} has a number`);
  }
  assert.deepEqual(
    tops,
    tops.toSorted((a, b) => a - b),
    'fix first, needs work, thinly tested, thin modules, unused exports',
  );
  const structure = findingText(snapshot, 'cycle:');
  assert.equal(await rowOf(page, structure).count(), 0, 'no Structure finding');
});

void test('the quality findings have pins with the numbers of the list', OPTIONS, async (t) => {
  const snapshot = qualitySnapshot(DEBT);
  const first = snapshot.lenses.quality.find((one) => one.kind === 'fix-first').text;
  const { page, shapes } = await shapesOf(t, { hash: QUALITY_LOOK, body: JSON.stringify(snapshot) });
  await rowOf(page, first).first().waitFor();
  const number = await rowNumber(page, first);
  const pins = Object.keys(shapes.circles).map((at) => Number(shapes.texts[at]));
  assert.ok(pins.includes(number), `a pin ${number} among ${pins}`);
});

const historyRecord = (at, grade, count, id) => ({
  sha: id,
  at,
  grade,
  ratio: 0.31,
  coverageGrade: 'C',
  note: '',
  architecture: { issues: count },
  files: [{ file: 'saves/format.mjs', grade: 'D', lines: 3111, issues: issuesOf(count), churn: 4, hotspot: 100 }],
});

function weekHistory(sha) {
  return [
    historyRecord('2026-05-01T10:00:00.000Z', 'A', 9, '1'.repeat(40)),
    historyRecord('2026-05-08T09:00:00.000Z', 'B', 3, '2'.repeat(40)),
    historyRecord('2026-05-12T10:00:00.000Z', 'C', 4, '3'.repeat(40)),
    historyRecord('2026-05-15T10:00:00.000Z', 'D', 5, sha),
  ];
}

void test('the box of Code quality has the grade, the issues and their change over a week', OPTIONS, async (t) => {
  const kept = readFileSync(historyFile(repo.root), 'utf8');
  t.after(() => writeFileSync(historyFile(repo.root), kept));
  const history = weekHistory(JSON.parse(kept.split('\n')[0]).sha);
  writeHistory(repo.root, history);
  const body = await (await fetch(`http://127.0.0.1:${api.address().port}/codebase`)).text();
  const { page } = await codebase(t, { hash: QUALITY_LOOK, body, history });
  await shown(page, /\b5 issues\b/iu)
    .first()
    .waitFor();
  const told = await toldBy(page);
  assert.match(told, /grade\W{0,3}D\b|^\s*D\s*$/imu, `the grade in: ${told}`);
  assert.match(told, /(\+\s?|▲\s?|↑\s?|up (by )?)2\b|\b2 (more|new)\b/iu, `2 more in: ${told}`);
  assert.match(told, /week/iu);
  assert.doesNotMatch(told, /\d\s?(min|h|hours?|minutes?)\b|time to fix/iu, 'no time to fix');
});

const BLUE = '#4493f8';
const SAVE_STORE = { part: 'Saves', area: 'Save store' };

const working = (n, files) => ({
  n,
  places: [{ ...SAVE_STORE, files, interface: files.includes('saves/index.mjs') }],
});
const INNER = working(317, ['saves/format.mjs', 'saves/store.mjs']);

function streamWork(work) {
  const tickets = work.map((one) => ({ title: `Ticket ${one.n}`, phase: 'code', run: 'p200', ...one }));
  const agents = work.map((one) => ({
    key: 'p200',
    ticket: one.n,
    role: 'coder',
    step: 'code',
    round: 1,
    state: 'working',
    lastTool: null,
  }));
  const changed = (model) => {
    const [feature, ...rest] = model.features ?? [];
    return {
      ...model,
      tickets,
      features: [{ ...feature, tickets }, ...rest.map((one) => Object.assign({}, one, { tickets: [] }))],
      run: model.run && { ...model.run, live: true, died: false, tickets, agents },
      hive: { ...model.hive, agents },
    };
  };
  const listen = EventSource.prototype.addEventListener;
  EventSource.prototype.addEventListener = function (type, listener, ...rest) {
    const own =
      type === 'message' && this.url.includes('/events')
        ? (event) => listener({ data: JSON.stringify(changed(JSON.parse(event.data))) })
        : listener;
    return listen.call(this, type, own, ...rest);
  };
}

const tagsOf = (drawn, n) => drawn.texts.filter((one) => one.text.includes(`#${n}`));
const spotsOf = (texts) => new Set(texts.map((one) => `${Math.round(one.x)},${Math.round(one.y)}`)).size;
const bluesOf = (drawn) =>
  [...drawn.fills, ...drawn.inks.map((one) => one.colour), ...drawn.texts.map((one) => one.colour)].filter(
    (one) => one.toLowerCase() === BLUE,
  ).length;

async function inList(page, wanted) {
  await rowOf(page, wanted).first().waitFor();
  return rowOf(page, wanted).allTextContents();
}

void test('a ticket in progress has a blue tag on each changed file', OPTIONS, async (t) => {
  const hash = '#codebase/Saves/Save%20store';
  const plain = await codebase(t, { hash });
  await settle(plain.page);
  const untagged = await frame(plain.page);
  assert.equal(tagsOf(untagged, 317).length, 0);
  const { page } = await codebase(t, { hash, work: [INNER] });
  await settle(page);
  const drawn = await frame(page);
  assert.ok(spotsOf(tagsOf(drawn, 317)) >= 2, `a tag for each of the 2 files: ${drawn.text}`);
  assert.ok(bluesOf(drawn) > bluesOf(untagged), 'the tags are blue');
});

void test('the area has a mark with the ticket number, and its tip names the role and files', OPTIONS, async (t) => {
  const { page } = await codebase(t, { work: [INNER] });
  const [mark] = tagsOf(await frame(page), 317);
  assert.ok(mark, 'the mark is drawn at the level of the repo');
  const box = await canvasOf(page).boundingBox();
  await page.mouse.move(box.x + mark.x + 3, box.y + mark.y - 3);
  await settle(page);
  const tip = await canvasOf(page).getAttribute('title');
  assert.match(tip, /coder/iu);
  assert.match(tip, /format\.mjs/u);
  assert.match(tip, /store\.mjs/u);
});

void test('the row Agents at work under the map lists the tickets with their places', OPTIONS, async (t) => {
  const other = {
    n: 318,
    places: [{ part: 'Rendering', area: 'Draw', files: ['rendering/draw.mjs'], interface: false }],
  };
  const { page } = await codebase(t, { work: [INNER, other] });
  const label = shown(page, /Agents at work/u).first();
  await label.waitFor();
  const canvas = await canvasOf(page).boundingBox();
  assert.ok((await label.boundingBox()).y > canvas.y + canvas.height / 2, 'under the map');
  const row = await label.evaluate((element) => {
    let at = element;
    while (at.parentElement && at.id !== 'view' && !/#317[\s\S]*#318|#318[\s\S]*#317/u.test(at.innerText)) {
      at = at.parentElement;
    }
    return at.innerText;
  });
  for (const wanted of ['#317', '#318', 'Save store', 'Draw']) {
    assert.ok(row.includes(wanted), `${wanted} in: ${row}`);
  }
});

void test('a ticket that changes an interface file is a finding with the relying parts', OPTIONS, async (t) => {
  const face = JSON.parse(snapshotText).interfaces.find((one) => one.part === 'Saves');
  const offered = face.names.filter((one) => one.file === 'saves/index.mjs');
  const relying = [...new Set(offered.flatMap((one) => one.reliedOnBy))];
  assert.ok(relying.length > 0);
  const { page } = await codebase(t, { hash: LOOK, work: [working(317, ['saves/index.mjs'])] });
  const [text] = await inList(page, /#317 is changing the interface of Saves/u);
  assert.ok(text, 'in the findings list');
  assert.ok(text.includes('index.mjs'), text);
  for (const part of relying) assert.ok(text.includes(part), `${part} in: ${text}`);
});

void test('two tickets in one area are one finding that names both', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: LOOK, work: [INNER, working(318, ['saves/store.mjs'])] });
  const wanted = /^(?=[\s\S]*#317)(?=[\s\S]*#318)(?=[\s\S]*Save store)/u;
  assert.equal((await inList(page, wanted)).length, 1);
});

void test('the tags of the agents at work show in all three lenses', OPTIONS, async (t) => {
  const { page } = await codebase(t, { work: [INNER] });
  for await (const hash of ['#codebase', '#codebase?lens=stories', '#codebase?lens=quality']) {
    await go(page, hash);
    await page.keyboard.press('0');
    await settle(page);
    assert.ok(tagsOf(await frame(page), 317).length > 0, hash);
  }
});

const scrolls = (el) => /auto|scroll/u.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight;
const phone = async (t, options) => {
  const opened = await codebase(t, options);
  await opened.page.setViewportSize({ width: 390, height: 844 });
  await settle(opened.page);
  return opened;
};
const boxOf = (page, selector) => page.locator(`#view ${selector}`).first().boundingBox();

void test('at 390 px the order is map, findings, outline and the map keeps 45% of the height', OPTIONS, async (t) => {
  const { page } = await phone(t);
  const map = await boxOf(page, '.cb-stage');
  const findings = await boxOf(page, '.cb-findings');
  const outline = await boxOf(page, '.cb-outline');
  assert.ok(findings && outline, 'the list and the outline show');
  assert.ok(findings.y >= map.y + map.height - 1, 'findings under the map');
  assert.ok(outline.y >= findings.y + findings.height - 1, 'outline under the findings');
  assert.ok(Math.abs(findings.width - 390) <= 2 || findings.width > 340, 'findings at full width');
  const whole = await page.evaluate(() => {
    let el = document.querySelector('#view .cb-stage').parentElement;
    while (getComputedStyle(el).display === 'contents') el = el.parentElement;
    return el.getBoundingClientRect().height;
  });
  assert.ok(Math.abs(map.height - whole * 0.45) <= 40, `map is 45% of the ${whole}px view, got ${map.height}`);
});

void test('at 390 px one scroll area moves the list and the outline', OPTIONS, async (t) => {
  const { page } = await phone(t);
  const scrollers = await page.evaluate((scrollsSrc) => {
    const isScroller = new Function(`return ${scrollsSrc}`)();
    const climb = (sel) => {
      const found = [];
      for (let el = document.querySelector(sel); el && el !== document.body; el = el.parentElement) {
        if (isScroller(el)) found.push(el);
      }
      return found;
    };
    const a = climb('.cb-findings');
    const b = climb('.cb-outline');
    return { shared: a.filter((el) => b.includes(el)).length, inner: a.length + b.length };
  }, scrolls.toString());
  assert.ok(scrollers.shared >= 1, 'one ancestor scrolls both');
});

void test('at 390 px a tap opens a finding with both fix buttons', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const around = findingText(snapshot, 'around:');
  const { page } = await phone(t);
  const row = rowOf(page, around).first();
  await row.scrollIntoViewIfNeeded();
  await row
    .locator('.cb-finding')
    .tap?.()
    .catch(() => null);
  if ((await row.locator('.cb-finding-detail').count()) === 0) await row.locator('.cb-finding').click();
  const opened = rowOf(page, around).first();
  await opened.locator('.cb-finding-detail').waitFor();
  assert.ok(await opened.getByRole('link', { name: 'Plan a fix' }).isVisible());
  assert.ok(await opened.getByRole('button', { name: 'Copy the fix for an agent' }).isVisible());
  const map = await boxOf(page, '.cb-stage');
  assert.ok(map.y + map.height > 0 && map.y < 844, 'the map stays in view');
});

void test('at 390 px the filter and a group work', OPTIONS, async (t) => {
  const { page } = await phone(t);
  const list = page.locator('#view .cb-findings');
  const all = await list.locator('.cb-finding').count();
  assert.ok(all > 0);
  await list.locator('.cb-filter').fill('no such word at all');
  await settle(page);
  assert.equal(await list.locator('.cb-finding').count(), 0);
  await list.locator('.cb-filter').fill('');
  await settle(page);
  assert.equal(await list.locator('.cb-finding').count(), all);
  const group = list.locator('.cb-group').first();
  const was = await group.getAttribute('aria-expanded');
  await group.click();
  assert.notEqual(await group.getAttribute('aria-expanded'), was);
});

void test('at 390 px the outline has no Findings section and Agents at work is not between', OPTIONS, async (t) => {
  const { page } = await phone(t);
  const outline = page.locator('#view .cb-outline').first();
  assert.equal(await outline.getByText(/^Findings$/u).count(), 0);
  assert.ok(await outline.getByRole('link', { name: 'Saves', exact: true }).first().isVisible());
  const findings = await boxOf(page, '.cb-findings');
  const outlineBox = await boxOf(page, '.cb-outline');
  const label = shown(page, /Agents at work/u).first();
  if ((await label.count()) > 0) {
    const at = await label.boundingBox();
    assert.ok(at.y < findings.y || at.y > outlineBox.y, 'not between the list and the outline');
  }
});

void test('at 390 px the Stories lens shows no findings list and still the outline', OPTIONS, async (t) => {
  const { page } = await phone(t, { hash: '#codebase?lens=stories' });
  assert.equal(await page.locator('#view .cb-findings:visible').count(), 0);
  assert.ok((await page.locator('#view .cb-outline:visible').count()) > 0);
});

for (const theme of ['dark', 'light']) {
  void test(`at 390 px there is no sideways scroll in ${theme}`, OPTIONS, async (t) => {
    const { page } = await phone(t, { theme });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(wide <= 0, `page is ${wide}px too wide`);
  });
}

void test(
  'at 1200 px the map has the whole width, the list is a box over it and the outline is hidden',
  OPTIONS,
  async (t) => {
    const { page } = await codebase(t, { hash: LOOK });
    await page.setViewportSize({ width: 1200, height: 900 });
    await settle(page);
    const map = await boxOf(page, '.cb-stage');
    const findings = await boxOf(page, '.cb-findings');
    const view = await page.locator('#view .codebase').boundingBox();
    assert.ok(Math.abs(map.width - view.width) <= 1, 'no panel beside the map');
    assert.ok(findings.x > map.x && findings.x + findings.width < map.x + map.width, 'the list is over the map');
    assert.equal(await page.locator('#view .cb-outline:visible').count(), 0);
  },
);

void test(
  'at 390 px a file of a part opens a sheet that closes, and the box then leads out to #codebase',
  OPTIONS,
  async (t) => {
    const { page } = await phone(t);
    const first = page.locator('#view .cb-finding').first();
    await first.scrollIntoViewIfNeeded();
    await first.click();
    await openFold(page, 'files');
    await page.locator('#view .cb-box [data-part="files"] a').first().click();
    const panel = page.locator('#view .cb-panel').first();
    await panel.waitFor();
    await page.locator('button[aria-label="Close the panel"]').first().click();
    await settle(page);
    assert.equal(await page.locator('#view .cb-panel').count(), 0, 'the sheet is closed');
    await page.getByRole('link', { name: 'Whole repo (Esc)' }).click();
    await settle(page);
    assert.match(await page.evaluate(() => location.hash), /^#codebase(\?.*)?$/u);
    assert.equal(await page.locator('#view .cb-panel').count(), 0);
  },
);

void test('the map opens with nothing over it, and one box shows what is asked for', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const box = page.locator('#view .cb-box');
  const look = page.locator('#view .cb-look');
  assert.equal(await box.isVisible(), false);
  assert.match(await look.innerText(), /^\s*\d+ to look at\s*$/u);
  const plain = await savesAt(page);
  await look.click();
  await box.waitFor();
  await page.keyboard.press('0');
  await settle(page);
  assert.equal(await look.getAttribute('aria-expanded'), 'true');
  assert.ok((await savesAt(page)).x > plain.x, 'the map makes room for the box');
  await page.getByRole('link', { name: 'Close', exact: true }).click();
  await box.waitFor({ state: 'hidden' });
  await page.keyboard.press('0');
  await settle(page);
  assert.ok(Math.abs((await savesAt(page)).x - plain.x) < 3, 'and takes it back');
});

void test('the menu finds a part, an area and a file, and closes on a pick or Esc', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const menu = page.locator('#view .kit-pick');
  const unfold = () => menu.locator('> summary').click();
  await unfold();
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('open'), null);
  assert.equal(await placeOf(page), '#codebase', 'Esc only closes the menu');
  await unfold();
  await menu.locator('.kit-find').fill('format.mjs');
  await menu.getByRole('link', { name: 'saves/format.mjs' }).waitFor();
  await menu.locator('.kit-find').fill('save store');
  await menu.getByRole('link', { name: 'Saves › Save store' }).click();
  await atPlace(page, '#codebase/Saves/Save store');
  assert.equal(await menu.getAttribute('open'), null);
  await menu.locator('.kit-picked', { hasText: 'Save store' }).waitFor();
  await page.locator('#view .cb-up').click();
  await atPlace(page, '#codebase/Saves');
});

void test('no use shows a number until Every wire is on', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const numbers = async (hash) => {
    await go(page, hash);
    const drawn = await frame(page);
    return drawn.texts.filter((one) => /^\d+$/u.test(one.text)).length;
  };
  const { page } = await codebase(t, { body: JSON.stringify(snapshot) });
  const calm = await numbers('#codebase');
  const every = await numbers('#codebase?wires=all');
  assert.ok(every > calm, `the numbers of the wires show with every wire: ${every} over ${calm}`);
  await openLayers(page);
  assert.equal(await page.getByRole('switch', { name: 'Every wire' }).isChecked(), true);
  await page.getByRole('switch', { name: 'Every wire' }).uncheck();
  await page.waitForFunction(() => !location.hash.includes('wires='));
});

void test('a pick of a story keeps the box of the findings and the layers that are on', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: '#codebase?lens=stories&look=on&wires=all' });
  await page.locator('#view .cb-stories button').first().click();
  await page.waitForFunction(() => location.hash.includes('story='));
  assert.deepEqual(Object.keys(await queryOf(page)).toSorted(), ['lens', 'look', 'story', 'wires']);
  await page.locator('#view button[data-lens="quality"]').click();
  await page.locator('#view .cb-findings').waitFor();
});

void test('a press on the closed tests opens them, and one on the user opens the stories', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  for (const file of snapshot.files.filter((one) => one.path.startsWith('rendering/'))) file.dev = true;
  const { page } = await codebase(t, { body: JSON.stringify(snapshot) });
  await clickText(page, 'Tests');
  await page.waitForFunction(() => location.hash.includes('dev=on'));
  await settle(page);
  assert.match((await frame(page)).text, /Rendering: tests/u);
  await go(page, '#codebase');
  const world = worldOf(snapshot);
  const pages = (await frame(page)).texts.findLast((one) => one.text === 'Web UI');
  const scale = (await scaleOf(page)) / 100;
  const part = world.parts.find((one) => one.name === 'Web UI');
  const box = await canvasOf(page).boundingBox();
  await page.mouse.click(
    box.x + pages.x + (world.user.x + world.user.width / 2 - part.rect.x) * scale,
    box.y + pages.y + (world.user.y + 4 - part.title.base) * scale,
  );
  await page.waitForFunction(() => location.hash.includes('lens=stories'));
});

void test('the hints are not counted as things to look at, and are under a head of their own', OPTIONS, async (t) => {
  const snapshot = JSON.parse(snapshotText);
  const problems = structureOf(snapshot).filter((one) => one.severity !== 'info').length;
  const hints = Array.from({ length: 20 }, (_, at) => ({
    id: `pair:${at}`,
    kind: 'pair',
    severity: 'info',
    title: `one + two ${at}`,
    text: `The pair ${at}.`,
    files: [],
    parts: [],
    place: 'saves/store.mjs',
  }));
  for (const list of new Set([snapshot.findings, structureOf(snapshot)])) list.push(...hints);
  const { page } = await codebase(t, { hash: LOOK, body: JSON.stringify(snapshot) });
  assert.equal(await page.locator('#view .cb-look b').innerText(), String(problems));
  const head = page.locator('#view .cb-hints');
  assert.match(await head.innerText(), /Hints\s*\d+/u);
  assert.equal(await rowOf(page, 'The pair 0.').count(), 0, 'closed at first');
  await page.locator('#view .cb-group', { hasText: 'Files that change together' }).click();
  await rowOf(page, 'The pair 0.').first().waitFor();
  const plan = page.locator('#view .cb-plan');
  const [, all] = /^Plan the fix of all (\d+)$/u.exec(await plan.locator('.cb-plan-all').innerText());
  const sides = await plan.locator('.cb-plan-sides a').allInnerTexts();
  assert.equal(sides[0], `Structure ${problems}`, 'the hints of the open lens are left out');
  assert.equal(
    sides.reduce((sum, side) => sum + Number(side.match(/\d+$/u)[0]), 0),
    Number(all),
    `every lens is in the count: ${sides.join(', ')}`,
  );
});

void test(
  'the accepted findings are off the count and off the map, under a head of their own with the reason',
  OPTIONS,
  async (t) => {
    const snapshot = JSON.parse(snapshotText);
    const id = idOf(snapshot, 'around:');
    const kept = structureOf(snapshot).find((one) => one.id === id);
    const reason = 'The store has one user.';
    const accepted = [{ ...kept, lens: 'structure', ref: id, accepted: { reason, at: '2026-12-23' } }];
    const structure = structureOf(snapshot).filter((one) => one.id !== id);
    snapshot.findings = snapshot.findings.filter((one) => one.id !== id);
    snapshot.lenses = { ...snapshot.lenses, structure, accepted };
    const { page } = await codebase(t, { hash: LOOK, body: JSON.stringify(snapshot) });
    const problems = structure.filter((one) => one.severity !== 'info').length;
    assert.equal(await page.locator('#view .cb-look b').innerText(), String(problems));
    assert.equal(await rowOf(page, kept.text).count(), 0, 'closed at first');
    await page.locator('#view .cb-group', { hasText: 'Accepted' }).click();
    await rowOf(page, kept.text).first().click();
    assert.equal(await page.locator('#view .cb-accepted').innerText(), `Accepted on 2026-12-23: ${reason}`);
    assert.equal(await page.locator('#view .cb-finding-plan').count(), 0, 'nothing to fix');
  },
);

void test('the Changes lens paints the lines of each file, then says the new problems', OPTIONS, async (t) => {
  const { page } = await codebase(t);
  const snapshot = JSON.parse(snapshotText);
  const asked = [];
  const held = Promise.withResolvers();
  await page.route(
    (url) => url.pathname === '/codebase/changes',
    async (route) => {
      const query = Object.fromEntries(new URL(route.request().url()).searchParams);
      asked.push(query);
      if (query.problems) await held.promise;
      const files = [
        { path: 'saves/store.mjs', added: 30, removed: 12 },
        { path: 'gone/old.mjs', added: 0, removed: 8, deleted: true },
      ];
      const fresh = query.problems ? { fresh: [{ id: idOf(snapshot, 'around:') }], fixed: 1 } : {};
      const body = {
        sha: snapshot.sha,
        since: query.since ?? 'branch',
        base: 'b',
        main: 'main',
        commits: 2,
        files,
        ...fresh,
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    },
  );
  await page.locator('#view button[data-lens="changes"]').click();
  const look = page.locator('#view .cb-look');
  await look.filter({ hasText: '2 files changed' }).waitFor();
  assert.match((await frame(page)).text, /\+30 −12/u, 'beside the name of the part');
  await look.click();
  const box = page.locator('#view .cb-box');
  await box.getByText('2 files in 2 commits, not in main yet.').waitFor();
  await box.getByText('Looking for new problems…').waitFor();
  held.resolve();
  await look.filter({ hasText: '1 new problem' }).waitFor();
  await box.getByText('1 new problem. 1 old one is gone.').waitFor();
  assert.equal(await box.locator('[data-change="Saves"]').count(), 1);
  assert.equal(await box.locator('[data-change="Not drawn on the map"] s').count(), 1, 'a file that is gone');
  await box.locator('button[data-since="week"]').click();
  await page.waitForFunction(() => location.hash.includes('since=week'));
  await box.getByText('in the last 7 days').waitFor();
  assert.deepEqual(asked.map((one) => [one.since ?? null, one.problems ?? null]).slice(0, 3), [
    [null, null],
    [null, 'on'],
    ['week', null],
  ]);
});

void test(
  'a press on a cycle or on the ban sign shows its imports and stays, a press beside lets go',
  OPTIONS,
  async (t) => {
    const snapshot = JSON.parse(snapshotText);
    const cycle = structureOf(snapshot).find((one) => one.kind === 'cycle');
    assert.ok(cycle?.ring.length > 1, 'the fixture has a cycle');
    const { page } = await codebase(t, { hash: LOOK });
    const lit = async () => {
      await settle(page);
      const { inks } = await frame(page);
      return inks.filter((one) => one.colour === AMBER && !one.dashed).length;
    };
    const rest = await lit();
    const row = rowOf(page, cycle.text).first().locator('.cb-finding');
    await row.click();
    assert.equal(await placeOf(page), '#codebase', 'the whole map stays');
    assert.ok((await lit()) > rest, 'the ring is drawn with the pointer away');
    await row.click();
    assert.equal(await lit(), rest, 'closing the row lets go');
  },
);

void test('at 390 px the map opens on one column, and the buttons go to the others and to all', OPTIONS, async (t) => {
  const { page } = await open(t);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await canvasOf(page).waitFor();
  const seg = page.locator('#view .cb-tiers');
  await seg.waitFor();
  assert.equal(await seg.locator('[aria-pressed="true"]').getAttribute('data-tier'), 'front');
  await settle(page);
  const one = await scaleOf(page);
  await seg.locator('[data-tier="all"]').click();
  await settle(page);
  assert.ok((await scaleOf(page)) < one, 'all of it is smaller');
  await page.setViewportSize(VIEWPORT);
  assert.equal(await seg.isVisible(), false, 'a wide window has no such buttons');
});

const FEATURE = '#feature/312?lens=code';
const AGREED = {
  branch: null,
  touched: [],
  verdict: {
    state: 'broken',
    words: '1 agreed thing is missing',
    items: {
      'file:saves/store.mjs': { state: 'respected', why: null },
      'file:saves/undo.mjs': { state: 'missing', why: 'It is not there.' },
      'file:notes/undo.md': { state: 'waiting', why: null },
    },
    extra: [
      {
        part: 'code',
        key: 'file:webui/hud.mjs',
        name: 'hud.mjs',
        state: 'extra',
        change: 'edit',
        at: ['webui/hud.mjs'],
      },
    ],
  },
  impact: {
    files: [
      { path: 'saves/store.mjs', change: 'edit', part: 'Saves', area: null, note: 'Keeps the last step.' },
      { path: 'saves/undo.mjs', change: 'new', part: 'Saves', area: null },
      { path: 'notes/undo.md', change: 'new', part: null, area: null },
    ],
    interfaces: [],
  },
};

const lensNow = (page) => page.locator('#view [aria-label="Lens"] [aria-pressed="true"]').getAttribute('data-lens');
const contractRow = (page, file) => page.locator(`#view .ct-box [data-key="file:${file}"]`);

void test(
  'in a feature the view opens on the contract, and every other lens stays in the feature',
  OPTIONS,
  async (t) => {
    const { page } = await codebase(t, { hash: FEATURE, answers: { '/contract': AGREED } });
    const box = page.locator('#view .ct-box');
    await box.waitFor();
    assert.equal(await lensNow(page), 'contract');
    assert.equal(await box.locator('[data-key]').count(), 4);
    assert.match(await contractRow(page, 'notes/undo.md').textContent(), /Not on the map of the code/u);
    await settle(page);
    const { texts, text } = await frame(page);
    assert.match(text, /✕ undo/u, 'the new file that is missing is a ghost');
    const sign = texts.findLast((one) => one.text === '✓');
    assert.ok(sign, 'the file that is as agreed has its sign');

    await contractRow(page, 'saves/store.mjs').click();
    await settle(page);
    const near = await scaleOf(page);
    await contractRow(page, 'saves/store.mjs').click();
    await settle(page);
    assert.ok((await scaleOf(page)) < near, 'letting go shows all that changes again');

    for await (const other of ['structure', 'stories', 'quality', 'changes']) {
      await page.locator(`#view [aria-label="Lens"] [data-lens="${other}"]`).click();
      await box.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => location.hash), `${FEATURE}&show=${other}`);
      assert.equal(await lensNow(page), other);
      await page.locator('#view [aria-label="Lens"] [data-lens="contract"]').click();
      await box.waitFor();
      assert.equal(await page.evaluate(() => location.hash), FEATURE);
    }
  },
);

void test('a press on a marked file picks its row, and an open part shows its own box', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: FEATURE, answers: { '/contract': AGREED } });
  await contractRow(page, 'saves/store.mjs').click();
  await settle(page);
  const { texts } = await frame(page);
  const sign = texts.findLast((one) => one.text === '✓');
  const canvas = await canvasOf(page).boundingBox();
  await contractRow(page, 'notes/undo.md').click();
  await contractRow(page, 'saves/store.mjs').click();
  await settle(page);
  await contractRow(page, 'saves/store.mjs').evaluate((row) => row.setAttribute('aria-pressed', 'stale'));
  await page.mouse.click(canvas.x + sign.x - 30, canvas.y + sign.y);
  await page.waitForFunction(() => !document.querySelector('.ct-box [aria-pressed="stale"]'));
  assert.equal(await page.evaluate(() => location.hash), FEATURE, 'the press opened no file');

  await page.evaluate((hash) => {
    location.hash = `${hash}&place=Saves`;
  }, FEATURE);
  const box = page.locator('#view .cb-box');
  await box.getByRole('heading', { name: /Saves/u }).waitFor();
  assert.equal(await page.locator('#view .ct-box').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('#view .ct-box').waitFor();
});

void test('a new reading of the contract changes the box and leaves the camera of the user', OPTIONS, async (t) => {
  const answers = { '/contract': structuredClone(AGREED) };
  const { page } = await codebase(t, { hash: FEATURE, answers });
  await contractRow(page, 'saves/undo.mjs').waitFor();
  await page.locator('#view').getByRole('button', { name: 'Zoom in' }).click();
  await settle(page);
  const mine = await scaleOf(page);
  await page.evaluate(async () => {
    const { src } = document.querySelector('script[type="module"][src*="/shell/shell.mjs"]');
    const { extrasFor, setExtras } = await import(new URL('seat.mjs', src).href);
    const { render } = await import(new URL('../views/codebase/codebase.mjs', src).href);
    const now = extrasFor('codebase');
    const items = now.items.map((one) => ({ ...one, state: 'respected', why: null }));
    setExtras('codebase', { ...now, key: 'next', items });
    render(document.querySelector('.codebase').parentElement, null, { redraw() {} });
  });
  assert.equal(await contractRow(page, 'saves/undo.mjs').getAttribute('data-state'), 'respected');
  await settle(page);
  assert.equal(await scaleOf(page), mine);
});

void test('nothing of a host stays in the view alone', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: FEATURE, answers: { '/contract': AGREED } });
  await contractRow(page, 'saves/store.mjs').click();
  await settle(page);
  const near = await scaleOf(page);
  await page.evaluate(() => {
    location.hash = '#codebase?lens=contract';
  });
  await page.locator('#view .ct-box').waitFor({ state: 'detached' });
  await settle(page);
  assert.equal(await lensNow(page), 'structure');
  assert.equal(await page.locator('#view [data-lens="contract"]').count(), 0);
  assert.ok((await scaleOf(page)) < near, 'the whole map is fitted');
});

const threatAt = (file, line) => ({ file, line, problem: null });
const THREAT_MODEL = {
  state: 'draft',
  actors: [
    { id: 'site', name: 'A website', does: 'calls your PC' },
    { id: 'pkg', name: 'A package author', does: null },
  ],
  assets: [
    { id: 'saves', name: 'Your saves' },
    { id: 'pc', name: 'Your PC' },
  ],
  threats: [
    {
      id: 'steal',
      title: 'A page reads a save',
      from: 'site',
      to: 'saves',
      state: 'open',
      in: [threatAt('webui/play.mjs', 2), threatAt('saves/format.mjs', 7)],
      guard: null,
      why: 'Nothing checks who asks.',
      accepted: null,
      proof: [],
      problems: [],
    },
    {
      id: 'build',
      title: 'A package turns bad',
      from: 'pkg',
      to: 'pc',
      state: 'guarded',
      in: [threatAt('package.json', null)],
      guard: threatAt('saves/store.mjs', 3),
      why: 'Every package is locked.',
      accepted: null,
      proof: [],
      problems: [],
    },
  ],
  problems: [],
  digest: 'one',
  confirmedAt: null,
};
const threatBody = (threatModel, more = {}) =>
  JSON.stringify({ ...JSON.parse(snapshotText), build: ['package.json', 'Makefile'], ...more, threatModel });
const SECURITY = '#codebase?lens=security';
const linesDrawn = (page) => page.locator('#view .th-map').getAttribute('data-lines');

void test('a repo with no threat model says so, and lists the ways in with their lines', OPTIONS, async (t) => {
  const ways = {
    found: [
      { file: 'webui/play.mjs', way: 'port', side: 'in', name: 'Opens a port', lines: [4], part: 'Web UI' },
      { file: 'webui/talk.mjs', way: 'message', side: 'in', name: 'Answers messages', lines: [3, 5, 8, 9, 12] },
      { file: 'webui/set.mjs', way: 'env', side: 'in', name: 'Reads settings', lines: [6], quiet: true },
    ],
    unread: [{ ext: '.java', files: 2 }],
  };
  const body = threatBody(undefined, { ways });
  const { page } = await codebase(t, { hash: SECURITY, body, answers: { '/pet/file': codeAnswer } });
  const box = page.locator('#view .cb-box');
  await box.getByText('No threat model yet').waitFor();
  assert.match(await page.locator('#view .cb-look').innerText(), /No threat model yet/u);
  await box.getByText('Not read for ways in: .java (2 files).').waitFor();
  await box.getByText('5 places, first line 3').waitFor();
  assert.equal(await box.getByRole('button', { name: 'set.mjs' }).isVisible(), false);
  await box.getByText('Settings it reads').click();
  await box.getByRole('button', { name: 'set.mjs' }).waitFor();
  assert.equal(await page.locator('#view .th-chip').count(), 0);
  await box.getByRole('button', { name: 'play.mjs' }).click();
  await codeIn(page).waitFor();
  assert.equal(await openTab(page).getAttribute('title'), 'webui/play.mjs');
});

void test('a draft asks what to protect and from whom, and Confirm sends what is unticked', OPTIONS, async (t) => {
  const confirmed = { ...THREAT_MODEL, state: 'confirmed', digest: 'two', confirmedAt: '2026-05-15' };
  const body = threatBody(THREAT_MODEL);
  const answers = { '/codebase/threats/confirm': { threatModel: confirmed } };
  const { page } = await codebase(t, { hash: SECURITY, body, answers });
  const sent = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/codebase/threats/confirm')) sent.push(request.postDataJSON());
  });
  assert.match(await page.locator('#view .cb-look').innerText(), /1\s+open threat · draft/u);
  assert.equal(await linesDrawn(page), '0', 'the model comes before the threats');
  await page.locator('[data-tick="pc"]').uncheck();
  await page.getByText('Confirm also takes out 1 threat of what is unticked.').waitFor();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByText(/Confirmed 2026-05-15/u).waitFor();
  assert.deepEqual(sent, [{ digest: 'one', drop: ['pc'] }]);
  assert.equal(await page.locator('[data-act="confirm-threats"]').count(), 0);
  assert.equal(await linesDrawn(page), '2');
});

void test('a press on a person, an asset or a threat keeps its lines alone', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: SECURITY, body: threatBody({ ...THREAT_MODEL, state: 'confirmed' }) });
  const chip = (id) => page.locator(`#view .th-chip[data-who="${id}"]`);
  assert.equal(await linesDrawn(page), '2');
  await chip('pkg').click();
  await page.waitForFunction(() => location.hash.includes('who=pkg'));
  await settle(page);
  assert.equal(await linesDrawn(page), '1');
  assert.deepEqual(await page.locator('#view .th-row').allInnerTexts(), ['A package turns bad']);
  await chip('pkg').click();
  await settle(page);
  assert.equal(await linesDrawn(page), '2');
  await page.locator('[data-threat="steal"]').click();
  await page.getByText('Nothing checks who asks.').waitFor();
  assert.equal(await linesDrawn(page), '1');
  const tags = await page.locator('#view .th-tag[data-kind="tile"]').allInnerTexts();
  assert.deepEqual(tags, ['play.mjs', 'format.mjs'], 'the files of the threat are named on the map');
});

void test('a click on a file of a threat opens its code at the line of the threat', OPTIONS, async (t) => {
  const body = threatBody({ ...THREAT_MODEL, state: 'confirmed' });
  const { page } = await codebase(t, { hash: `${SECURITY}&threat=steal`, body });
  await page.locator('#view .th-tag', { hasText: 'format.mjs' }).click();
  await filesOf(page).getByText('Ln 7, Col 1').waitFor();
});

void test('the build files stand under the map, and a press opens the file', OPTIONS, async (t) => {
  const body = threatBody({ ...THREAT_MODEL, state: 'confirmed' });
  const { page } = await codebase(t, { hash: SECURITY, body });
  const dock = page.locator('#view .th-tag[data-kind="dock"]');
  assert.deepEqual(await dock.allInnerTexts(), ['package.json', 'Makefile']);
  await dock.first().click();
  await codeIn(page).waitFor();
  assert.equal(await openTab(page).getAttribute('title'), 'package.json');
});

void test('a broken threat model is a red warning with its reasons', OPTIONS, async (t) => {
  const problems = [{ threat: null, text: 'It is no JSON.' }];
  const body = threatBody({ ...THREAT_MODEL, state: 'broken', actors: [], assets: [], threats: [], problems });
  const { page } = await codebase(t, { hash: SECURITY, body });
  await page.getByText('The threat model cannot be read').waitFor();
  await page.getByText('It is no JSON.').waitFor();
  assert.match(await page.locator('#view .cb-look').innerText(), /Threat model broken/u);
});

const sideBox = (page) => page.locator('#view .cb-box');

async function draftedModel(t, { over = {}, changes = {}, accept } = {}) {
  const drawn = JSON.parse(threatBody({ ...THREAT_MODEL, ...over }));
  drawn.changes = { threats: { steal: 'new', build: 'new' }, sides: { site: 'new' }, removed: [], ...changes };
  const opened = await codebase(t, { hash: SECURITY, answers: chatDraft('First model', 'threats', drawn) });
  const sent = [];
  await opened.page.route(
    (url) => /^\/pet\/draft\/(?:accept|discard)$/u.test(url.pathname),
    (route) => {
      sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]);
      return route.fulfill({
        status: accept ? 200 : 409,
        contentType: 'application/json',
        body: JSON.stringify(accept ?? { error: 'The file changed since this draft was made.' }),
      });
    },
  );
  return { ...opened, sent };
}

void test('one button opens a chat with the prompt ready, and nothing is sent', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: SECURITY, body: threatBody(undefined) });
  await sideBox(page).locator('[data-act="draft-threats"]').click();
  await askBox(page).waitFor();
  assert.match(await askBox(page).inputValue(), /^Draft the threat model of this repo/u);
  await page.locator('.ck-composer .ck-att', { hasText: 'What to do' }).waitFor();
  assert.equal(await page.locator('.talk-you').count(), 0);
});

void test('a draft of the chat is drawn on the map, and Confirm leaves out what was unticked', OPTIONS, async (t) => {
  const done = { ...THREAT_MODEL, state: 'confirmed', confirmedAt: '2026-12-27', digest: 'two' };
  const { page, sent } = await draftedModel(t, {
    accept: { ok: true, patch: { state: 'accepted', commit: null, threatModel: done } },
  });
  const box = sideBox(page);
  await box.getByText('Nothing is written until you confirm.').waitFor();
  assert.equal(await linesDrawn(page), '2');
  await box.locator('[data-tick="pkg"]').uncheck();
  await settle(page);
  assert.equal(await linesDrawn(page), '1');
  await box.locator('[data-tab="threats"]').click();
  await box.locator('[data-threat="steal"]').click();
  await box.locator('[data-act="leave-out"]').click();
  await settle(page);
  assert.equal(await linesDrawn(page), '0');
  await box.locator('[data-act="leave-out"]').click();
  await box.locator('[data-tab="model"]').click();
  await answering(page, '/pet/drafts', { drafts: [] });
  await box.locator('[data-act="confirm-threats"]').click();
  await box.getByText('Confirmed 2026-12-27').waitFor();
  assert.deepEqual(sent, [['/pet/draft/accept', { id: 'toolu_draft', drop: ['pkg'] }]]);
});

void test(
  'a draft that changes a model shows its threats first, marked, and a refusal in words',
  OPTIONS,
  async (t) => {
    const { page, sent } = await draftedModel(t, {
      changes: {
        threats: { steal: 'changed', build: 'same' },
        sides: { site: 'same' },
        removed: [{ id: 'old', title: 'An old threat' }],
      },
    });
    const box = sideBox(page);
    await box.locator('[data-threat="steal"] .chip', { hasText: 'Changed' }).waitFor();
    assert.equal(await box.locator('[data-threat="build"] .chip').count(), 0);
    await box.getByText('An old threat').waitFor();
    await box.locator('[data-tab="model"]').click();
    await box.locator('[data-act="confirm-threats"]').click();
    await box.getByText('The file changed since this draft was made.').waitFor();
    await box.locator('[data-act="discard-threats"]').click();
    assert.deepEqual(sent.at(-1), ['/pet/draft/discard', { id: 'toolu_draft' }]);
  },
);

void test('what no threat names can be handed to an agent', OPTIONS, async (t) => {
  const ways = {
    found: [{ file: 'saves/index.mjs', way: 'port', side: 'in', name: 'Opens a port', lines: [4], part: 'Saves' }],
    unread: [],
  };
  const body = threatBody({ ...THREAT_MODEL, state: 'confirmed' }, { ways });
  const { page } = await codebase(t, { hash: SECURITY, body });
  await sideBox(page).getByText('Found, in no threat').click();
  await sideBox(page).locator('[data-act="update-threats"]').click();
  await askBox(page).waitFor();
  assert.match(await askBox(page).inputValue(), /^Update the threat model/u);
});

async function actingModel(t, threat, over = {}) {
  const threats = [{ ...THREAT_MODEL.threats[0], ...threat }];
  const model = { ...THREAT_MODEL, state: 'confirmed', confirmedAt: '2026-12-27', threats, ...over };
  const opened = await codebase(t, { hash: `${SECURITY}&threat=steal`, body: threatBody(model) });
  const sent = [];
  const answers = [];
  await opened.page.route(
    (url) => url.pathname === '/codebase/threats/act',
    (route) => {
      const { status = 200, body } = answers.shift();
      sent.push(route.request().postDataJSON());
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    },
  );
  const next = (change, digest = 'two') => ({
    threatModel: { ...model, digest, threats: [{ ...threats[0], ...change }] },
  });
  return { ...opened, box: sideBox(opened.page), sent, answers, next, digest: model.digest };
}

void test('an open threat can be audited, planned, or accepted with a reason, and reopened', OPTIONS, async (t) => {
  const { page, box, sent, answers, next, digest } = await actingModel(t, { state: 'open', guard: null, proof: [] });
  assert.match(await box.locator('[data-act="plan-fix"]').getAttribute('href'), /^#plan\?file=.+&ask=Plan\+a\+fix/u);
  await box.locator('[data-act="ask-reason"]').click();
  await box.locator('[data-act="accept-risk"]').click();
  assert.deepEqual(sent, [], 'no reason, no request');
  await box.getByLabel('Why can you live with it?').fill('Only my own pages run here.');
  answers.push({ status: 409, body: { error: 'The threat model changed since you read it.' } });
  await box.locator('[data-act="accept-risk"]').click();
  await box.getByText('The threat model changed since you read it.').waitFor();
  assert.equal(await box.getByLabel('Why can you live with it?').inputValue(), 'Only my own pages run here.');
  const accepted = { state: 'accepted', accepted: 'Only my own pages run here.', acceptedAt: '2026-12-28' };
  answers.push({ body: next(accepted) });
  await box.locator('[data-act="accept-risk"]').click();
  await box.getByText('Accepted 2026-12-28: Only my own pages run here.').waitFor();
  assert.deepEqual(sent.at(-1), { act: 'accept', id: 'steal', digest, reason: 'Only my own pages run here.' });
  assert.equal(await box.locator('[data-act="audit"]').count(), 0);
  answers.push({ body: next({}, 'three') });
  await box.locator('[data-act="reopen"]').click();
  await box.locator('[data-act="audit"]').click();
  assert.deepEqual(sent.at(-1), { act: 'reopen', id: 'steal', digest: 'two' });
  await box.getByLabel(/^A website: what do they already have\?/u).fill('only a page you open');
  const told = next({}, 'four');
  told.threatModel.actors = [{ ...THREAT_MODEL.actors[0], holds: 'only a page you open' }, THREAT_MODEL.actors[1]];
  answers.push({ body: told });
  await box.locator('[data-act="say-holds"]').click();
  await askBox(page).waitFor();
  assert.deepEqual(sent.at(-1), { act: 'holds', id: 'steal', digest: 'three', reason: 'only a page you open' });
  assert.match(await askBox(page).inputValue(), /^Audit one threat/u);
});

const AUDIT = {
  at: '2026-12-28',
  found: 1,
  dropped: [{ title: 'A guess', why: 'the repo has no file x.mjs' }],
  held: ['The host check'],
  read: ['webui/play.mjs', 'saves/store.mjs'],
  changed: [],
  findings: [
    {
      id: 'h1',
      title: 'Any page can ask',
      attack: 'Sends a form.',
      guard: 'None looks at the origin.',
      file: 'webui/play.mjs',
      line: 2,
      quote: 'x',
      severity: 'high',
      sure: 80,
      state: 'open',
      problem: null,
    },
  ],
};

async function auditedModel(t, audit) {
  const actors = THREAT_MODEL.actors.map((one) => ({ ...one, holds: 'only a page you open' }));
  const body = threatBody({ ...THREAT_MODEL, actors, state: 'confirmed' }, { branch: null, audits: { build: audit } });
  const opened = await codebase(t, { hash: `${SECURITY}&threat=build`, body });
  const sent = [];
  const answers = [];
  await opened.page.route(
    (url) => url.pathname === '/codebase/audits/act',
    (route) => {
      const { status = 200, body: said } = answers.shift();
      sent.push(route.request().postDataJSON());
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(said) });
    },
  );
  return { ...opened, box: sideBox(opened.page), sent, answers };
}

void test('what an audit found is for the owner to decide, one by one', OPTIONS, async (t) => {
  const { box, sent, answers } = await auditedModel(t, AUDIT);
  await box.getByText('An audit found 1 hole').waitFor();
  await box.locator('[data-threat="build"] .chip', { hasText: '1 found' }).waitFor();
  assert.equal(await box.locator('[data-act="check"]').count(), 0, 'nobody checks a guard with an open hole');
  await box.locator('[data-finding="h1"]').click();
  await box.getByText('None looks at the origin.').waitFor();
  assert.match(await box.locator('[data-act="plan-finding"]').getAttribute('href'), /^#plan\?file=webui%2Fplay\.mjs/u);
  answers.push({ status: 409, body: { error: 'It changed.' } });
  await box.locator('[data-act="dismiss-finding"]').click();
  await box.getByText('It changed.').waitFor();
  const settled = { ...AUDIT, findings: [{ ...AUDIT.findings[0], state: 'dismissed' }] };
  answers.push({ body: { audits: { build: settled } } });
  await box.locator('[data-act="dismiss-finding"]').click();
  await box.getByText('Nothing left to decide').waitFor();
  assert.deepEqual(sent.at(-1), { act: 'dismiss', threat: 'build', id: 'h1' });
  await box.locator('[data-act="check"]').waitFor();
  await box.getByText('You decided').click();
  answers.push({ body: { audits: { build: AUDIT } } });
  await box.locator('[data-act="reopen-finding"]').click();
  await box.getByText('An audit found 1 hole').waitFor();
});

void test('an audit that found nothing never reads as safe, and says when it is out of date', OPTIONS, async (t) => {
  const none = { ...AUDIT, found: 0, findings: [], dropped: [], changed: ['saves/store.mjs'] };
  const { box } = await auditedModel(t, none);
  await box.getByText('Nothing found').waitFor();
  await box.getByText('2026-12-28, 2 files read').waitFor();
  await box.getByText('That is no proof that it is safe.').waitFor();
  await box.getByText('Out of date: store.mjs changed since. Audit again.').waitFor();
  assert.equal(await box.locator('.th-audit .chip').count(), 0);
});

const ATTACK = {
  at: '2026-12-28',
  state: 'held',
  phase: null,
  language: 'JavaScript',
  lock: 'It reads only this project.',
  unlocked: 'The programs it starts are not locked in.',
  rule: 'A page that is not Delamain is refused.',
  varies: 'The address.',
  misses: 'A real browser.',
  tries: 453438,
  seconds: 15,
  missed: null,
  without: null,
  input: null,
  plain: null,
  note: null,
  told: null,
  mends: [],
  file: 'docs/agents/attacks/build.mjs.txt',
  changed: [],
};
const HOLE = { ...AUDIT.findings[0], id: 'attack-1', title: 'A page with no address gets in', from: 'attack' };
const BY_ATTACK = { ...AUDIT, at: null, read: [], dropped: [], held: [], findings: [HOLE] };

async function attackedModel(t, attack, { audit = null, guard = threatAt('saves/store.mjs', 3) } = {}) {
  const model = { ...THREAT_MODEL, threats: [THREAT_MODEL.threats[0], { ...THREAT_MODEL.threats[1], guard }] };
  const more = { branch: null, audits: audit ? { build: audit } : {}, attacks: attack ? { build: attack } : {} };
  const body = threatBody({ ...model, state: 'confirmed' }, more);
  const opened = await codebase(t, { hash: `${SECURITY}&threat=build`, body });
  const sent = [];
  const answers = [];
  await opened.page.route(
    (url) => ['/codebase/attacks/act', '/codebase/attacks/ask', '/codebase/audits', '/pet/send'].includes(url.pathname),
    (route) => {
      const { status = 200, body: said } = answers.length > 1 ? answers.shift() : answers[0];
      sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]);
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(said) });
    },
  );
  const box = sideBox(opened.page);
  await box.locator('[data-act="audit"]').waitFor();
  return { ...opened, box, sent, answers, block: box.locator('[data-attack]') };
}

void test(
  'the button on a guard writes the attack ask in a new chat, and a cheap model answers',
  OPTIONS,
  async (t) => {
    const { page, box, sent, answers } = await attackedModel(t, null);
    const button = box.locator('[data-act="attack"]');
    assert.equal((await button.innerText()).trim(), 'Attack this guard');
    answers.push({ status: 409, body: { error: 'The guard moved.' } });
    await button.click();
    await box.getByText('The guard moved.').waitFor();
    assert.equal(await askBox(page).count(), 0, 'no chat without an ask');
    answers.splice(0, 1, { body: { text: 'Attack one guard: "A package turns bad".', brief: 'The whole ask.' } });
    await button.click();
    await askBox(page).waitFor();
    assert.match(await askBox(page).inputValue(), /^Attack one guard/u);
    assert.deepEqual(sent.at(-1), ['/codebase/attacks/ask', { threat: 'build' }]);
    const [request] = await Promise.all([
      page.waitForRequest((one) => one.url().endsWith('/pet/send')),
      askBox(page).press('Enter'),
    ]);
    assert.match(request.postDataJSON().settings.model, /haiku/iu);
  },
);

void test('a guard in a language with no way to attack it has no button', OPTIONS, async (t) => {
  const { box } = await attackedModel(t, null, { guard: threatAt('saves/store.rb', 3) });
  assert.equal(await box.locator('[data-act="attack"]').count(), 0);
});

void test('an attack that held says how often it tried, what it varied and what it cannot show', OPTIONS, async (t) => {
  const { box, block, sent, answers } = await attackedModel(t, ATTACK);
  await block.getByText('Attacked: 453,438 tries in 15 seconds, nothing broke').waitFor();
  assert.equal(await block.getAttribute('data-attack'), 'held');
  await box.locator('.th-proofs a, .th-proofs button', { hasText: 'Attacked' }).waitFor();
  assert.doesNotMatch(await box.innerText(), /\bsafe\b/iu);
  await block.getByText('Its tries and its limits').click();
  await block.getByText('A real browser.').waitFor();
  await block.getByText('It reads only this project.').waitFor();
  const running = { ...ATTACK, state: 'running', phase: 'real' };
  answers.push(
    { body: { audits: {}, attacks: { build: running } } },
    { body: { audits: {}, attacks: { build: ATTACK } } },
  );
  await block.locator('[data-act="run-attack"]').click();
  await block.getByText('Trying it on a copy of your code.').waitFor();
  assert.ok(await box.locator('[data-act="attack"]').isDisabled(), 'one attack at a time');
  await block.getByText('Attacked: 453,438 tries in 15 seconds, nothing broke').waitFor();
  assert.deepEqual(
    sent.map(([asked]) => asked),
    ['/codebase/attacks/act', '/codebase/audits'],
  );
  assert.deepEqual(sent[0][1], { act: 'run', threat: 'build' });
});

void test('an attack that got through is a finding on the threat that can be planned', OPTIONS, async (t) => {
  const broken = { ...ATTACK, state: 'broken', input: '"a"', plain: 'A page that sends no address.' };
  const { page, box, block } = await attackedModel(t, broken, { audit: BY_ATTACK });
  await block.getByText('The smallest input: A page that sends no address.').waitFor();
  await box.locator('[data-threat="build"] .chip', { hasText: '1 found' }).waitFor();
  assert.equal(await box.getByText('An attack found 1 hole').count(), 0, 'one block tells it');
  assert.equal((await box.locator('[data-act="audit"]').innerText()).trim(), 'Audit this');
  const row = block.locator('[data-finding="attack-1"]');
  await page.setViewportSize({ width: 390, height: 844 });
  await box.locator('[data-act="all-threats"]').waitFor();
  const [edge, inside] = [await box.boundingBox(), await row.boundingBox()];
  assert.ok(inside.x + inside.width <= edge.x + edge.width, 'the whole row fits a phone');
  assert.equal(await row.evaluate((el) => getComputedStyle(el).whiteSpace), 'normal');
  await page.setViewportSize(VIEWPORT);
  await box.locator('[data-act="all-threats"]').waitFor({ state: 'detached' });
  await row.click();
  assert.match(await block.locator('[data-act="plan-finding"]').getAttribute('href'), /which\+an\+attack\+found/u);
});

void test('an attack that misses a missing guard is too weak, and never counts', OPTIONS, async (t) => {
  const weak = { ...ATTACK, state: 'weak', without: 'removed', missed: 'The check returns at once.' };
  const { box, block } = await attackedModel(t, weak);
  await block.getByText('The attack is too weak').waitFor();
  await block.getByText('The check returns at once.').waitFor();
  assert.equal(await box.getByText(/^Attacked:/u).count(), 0);
  assert.equal(await box.locator('.th-proofs a, .th-proofs button', { hasText: 'Attacked' }).count(), 0);
  assert.equal(await block.locator('[data-act="run-attack"]').count(), 0);
});

void test('an attack goes out of date when the code of the guard changes', OPTIONS, async (t) => {
  const { box, block } = await attackedModel(t, {
    ...ATTACK,
    changed: ['saves/store.mjs', 'saves/a.mjs', 'saves/b.mjs', 'saves/c.mjs', 'saves/d.mjs'],
  });
  await block.getByText('store.mjs, a.mjs, b.mjs and 2 more changed since 2026-12-28.').waitFor();
  assert.equal(await block.getAttribute('data-attack'), 'stale');
  assert.equal(await box.locator('.th-proofs a, .th-proofs button', { hasText: 'Attacked' }).count(), 0);
  await block.locator('[data-act="run-attack"]').waitFor();
});

void test('an attack waits for the owner, who can read it before it runs', OPTIONS, async (t) => {
  const waits = { ...ATTACK, state: 'asks', tries: null, file: null, programs: false, attack: 'tryAll();', hash: 'h1' };
  const { block, sent, answers } = await attackedModel(t, waits);
  await block.getByText('The attack is ready').waitFor();
  await block.getByText('Nothing has run yet.').waitFor();
  await block.getByText('Read the program').click();
  await block.getByText('tryAll();').waitFor();
  assert.deepEqual(sent, [], 'nothing runs before the press');
  answers.push({ status: 409, body: { error: 'The attack changed.' } });
  assert.equal((await block.locator('[data-act="allow-attack"]').innerText()).trim(), 'Run it');
  await block.locator('[data-act="allow-attack"]').click();
  await block.getByText('The attack changed.').waitFor();
  assert.deepEqual(sent.at(-1), ['/codebase/attacks/act', { act: 'allow', threat: 'build', hash: 'h1' }]);
});

void test('an attack that starts other programs says so before it runs', OPTIONS, async (t) => {
  const asks = { ...ATTACK, lock: ATTACK.unlocked, state: 'asks', tries: null, file: null, programs: true, hash: 'h1' };
  const { block } = await attackedModel(t, asks);
  await block.getByText('The attack wants to start other programs').waitFor();
  await block.locator('.cb-say', { hasText: 'The programs it starts are not locked in.' }).waitFor();
  assert.equal((await block.locator('[data-act="allow-attack"]').innerText()).trim(), 'Allow it and run');
});

const NO_SCAN = {
  name: 'OSV-Scanner',
  at: null,
  problem: null,
  install: null,
  packages: [],
  files: [],
  changed: [],
  isPrivate: false,
  running: false,
};
const NO_LEAKS = { ...NO_SCAN, name: 'gitleaks', leaks: [] };

async function scannedModel(t, scans, answer) {
  const body = threatBody({ ...THREAT_MODEL, state: 'confirmed' }, { branch: null, scans });
  const { page } = await codebase(t, { hash: SECURITY, body });
  const sent = [];
  await page.route(
    (url) => url.pathname === '/codebase/scans',
    (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill(answer());
    },
  );
  const box = sideBox(page);
  await box.locator('[data-scan="packages"]').waitFor();
  return { page, box, sent };
}

void test('a check that never ran, failed or is not installed never looks clean', OPTIONS, async (t) => {
  const missing = {
    ...NO_SCAN,
    at: '2026-12-28',
    problem: 'OSV-Scanner is not installed.',
    install: 'get osv-scanner',
  };
  const { box, sent } = await scannedModel(t, { packages: NO_SCAN, secrets: NO_LEAKS }, () => ({
    json: { scans: { packages: missing, secrets: NO_LEAKS } },
  }));
  const packages = box.locator('[data-scan="packages"]');
  await packages.getByText('Sends the names and versions of the packages to osv.dev.').waitFor();
  assert.deepEqual(sent, [], 'nothing runs before the press');
  await packages.locator('[data-act="scan-packages"]').click();
  await packages.getByText('Not checked. OSV-Scanner is not installed.').waitFor();
  await packages.getByText('get osv-scanner').waitFor();
  assert.equal(await box.getByText('Nothing found').count(), 0);
  assert.deepEqual(sent, [{ kind: 'packages', join: false }]);
});

void test('packages with known holes are on the map and in the list, with a plan to fix them', OPTIONS, async (t) => {
  const hole = { id: 'GHSA-1', cve: 'CVE-2030-0001', severity: 'high', summary: 'Trouble', fixed: '1.2.3' };
  const holed = { name: 'tiny-args', version: '1.2.0', file: 'yarn.lock', dev: false, fixed: '1.2.3', holes: [hole] };
  const packages = { ...NO_SCAN, at: '2026-12-28', packages: [holed], more: 0, files: ['yarn.lock'], skipped: 0 };
  const leak = { rule: 'some-token', file: 'src/mail.py', line: 3, commit: 'a'.repeat(40), now: true };
  const secrets = { ...NO_LEAKS, at: '2026-12-28', leaks: [leak], more: 0 };
  const { page, box } = await scannedModel(t, { packages, secrets }, () => ({ status: 500, json: { error: 'No.' } }));
  await page.locator('.th-tag', { hasText: 'tiny-args' }).click();
  await box.getByText('In yarn.lock. 1.2.3 fixes all.').waitFor();
  assert.match(await box.locator('[data-act="plan-scan"]').getAttribute('href'), /^#plan\?file=yarn\.lock/u);
  await box.locator('[data-found^="leak:"]').click();
  await box.getByText('src/mail.py:3, commit aaaaaaaa').waitFor();
  assert.equal(await box.locator('.th-hole .th-place').count(), 0, 'a leaked line is not opened on the page');
  await box.locator('[data-act="scan-secrets"]').click();
  await box.locator('[data-scan="secrets"]').getByText('No.').waitFor();
});

void test('a check with nothing found says that it proves nothing', OPTIONS, async (t) => {
  const packages = { ...NO_SCAN, at: '2026-12-28', files: ['yarn.lock'], more: 0, skipped: 0, isPrivate: true };
  const { box } = await scannedModel(t, { packages, secrets: { ...NO_LEAKS, at: '2026-12-28', more: 0 } }, () => ({}));
  await box.getByText('Nothing found in 1 file. That is no proof that it is safe.').waitFor();
  await box.getByText('Nothing found in the commits. That is no proof that it is safe.').waitFor();
  await box.getByText('Private mode: looks only in the offline database on this PC.').waitFor();
});

void test(
  'the check of the owner shows as a proof, can be taken back, and says when it dropped',
  OPTIONS,
  async (t) => {
    const guard = { file: 'saves/index.mjs', line: 1, text: 'x', problem: null };
    const check = { kind: 'verified', name: 'Verified by a person', file: guard.file, line: 1, at: '2026-12-01' };
    const { box, sent, answers, next } = await actingModel(t, {
      state: 'guarded',
      guard,
      proof: [{ ...check, dropped: true, problem: null }],
    });
    await box.getByText('Your check of 2026-12-01 no longer counts: index.mjs changed.').waitFor();
    assert.equal(await box.locator('.th-proof[data-on]').count(), 0);
    answers.push({ body: next({ proof: [{ ...check, at: '2026-12-28', dropped: false, problem: null }] }) });
    await box.locator('[data-act="check"]').click();
    await box.locator('.th-proof[data-on]', { hasText: 'Verified by a person' }).waitFor();
    answers.push({ body: next({ proof: [] }) });
    await box.locator('[data-act="uncheck"]').click();
    await box.locator('[data-act="check"]').waitFor();
    assert.deepEqual(
      sent.map((one) => one.act),
      ['check', 'uncheck'],
    );
  },
);

void test('a draft offers no action on a threat but to leave it out', OPTIONS, async (t) => {
  const { page } = await draftedModel(t);
  await sideBox(page).locator('[data-tab="threats"]').click();
  await sideBox(page).locator('[data-threat="steal"]').click();
  await sideBox(page).locator('[data-act="leave-out"]').waitFor();
  assert.equal(await sideBox(page).locator('[data-act="audit"], [data-act="plan-fix"], [data-act="check"]').count(), 0);
});

void test('on a phone the path of a picked threat stands alone, and nothing scrolls sideways', OPTIONS, async (t) => {
  const { page } = await codebase(t, { hash: SECURITY, body: threatBody(THREAT_MODEL) });
  await page.setViewportSize({ width: 390, height: 844 });
  const box = sideBox(page);
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await box.locator('[data-tab="threats"]').click();
  assert.equal(await box.locator('[data-side]').count(), 4, 'who and what are there without the map');
  assert.equal(await sideways(), 0);
  await box.locator('[data-side="pc"]').click();
  await box.locator('[data-threat="steal"]').waitFor({ state: 'detached' });
  await box.locator('[data-threat="build"]').click();
  await box.locator('[data-act="all-threats"]').waitFor();
  assert.deepEqual(await box.locator('.th-path li').allInnerTexts(), [
    'From:\nA package author',
    'Way in:\npackage.json',
    'Guard:\nstore.mjs:3',
    'To:\nYour PC',
  ]);
  assert.equal(await page.locator('#view .cb-stage').isVisible(), false);
  assert.equal(await sideways(), 0);
  await box.locator('[data-act="all-threats"]').click();
  await page.locator('#view .cb-stage').waitFor();
});
