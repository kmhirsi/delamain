import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  utimesSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { pageRoutes } from './webui-routes.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { leanImpact } from '../../fixtures/draft-harness.mjs';
import { asks, fakeClaude, IDEA, init, result } from '../../fixtures/plan-session.mjs';
import { MAP } from '../v2/views/design/design-map.fixture.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { eventWords } from '../v2/shell/status.mjs';
import { loadPage } from '../../fixtures/page-load.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const HERE = import.meta.dirname;
const REPO = path.join(HERE, '..', '..', '..', '..');
const FIXTURE = path.join(HERE, '../..', 'fixtures', 'webui');
const V1 = ['webui', 'html'].join('.');
const BAR = ['Execution', 'Inbox', 'Planning', 'Agents', 'Insights', 'Health', 'Architecture'];
const HASHES = [
  'map',
  'feature/312',
  'feature/312?sel=316',
  'inbox',
  'plan',
  'agents',
  'git',
  'machines',
  'insights',
  'health',
];
const PHONE = { width: 390, height: 800 };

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

let chrome = null;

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

after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
});

async function open(t, { hash = '', viewport = PHONE } = {}) {
  const root = tempDir(t, 'webui-phone-');
  cpSync(FIXTURE, root, { recursive: true });
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-phone-home-') });
  t.after(() => server.close());
  await server.loaded();
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await loadPage(t, page, `${server.url}${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, errors };
}

const activity = (page) => page.getByRole('navigation', { name: 'Views' });
const viewLink = (page, name) => activity(page).getByRole('link', { name: new RegExp(`^${name}\\b`, 'u') });

const node = (page, n) => {
  const name = new RegExp(`^#${n}\\b`, 'u');
  return page.getByRole('link', { name }).or(page.getByRole('button', { name })).filter({ visible: true });
};

const overflow = (page) =>
  page.evaluate(() => {
    const parts = { body: 'body', view: '#view', inspector: '#inspector', box: '.ex-box' };
    const past = Object.entries(parts).map(([name, selector]) => {
      const el = document.querySelector(selector);
      return [name, el && el.clientWidth > 0 ? el.scrollWidth - el.clientWidth : 0];
    });
    return { page: document.scrollingElement.scrollWidth - innerWidth, ...Object.fromEntries(past) };
  });

const filesOf = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.includes('node_modules'));

void test('the v1 page is deleted and no test, source or doc refers to it', () => {
  assert.equal(existsSync(path.join(HERE, '../..', V1)), false, `${V1} still exists`);
  const named = [path.join(REPO, 'skills'), path.join(REPO, 'docs')]
    .flatMap((dir) => filesOf(dir))
    .filter((file) => /\.(?:mjs|md|json|html)$/u.test(file) && path.basename(file) !== 'swarm-log.md')
    .filter((file) => readFileSync(file, 'utf8').includes(V1))
    .map((file) => path.relative(REPO, file));
  assert.deepEqual(named, []);
});

void test('SKILL.md describes the new page', () => {
  const skill = readFileSync(path.join(HERE, '../..', 'SKILL.md'), 'utf8');
  const section = skill.slice(skill.indexOf('## Web UI'));
  assert.doesNotMatch(section, /shell of Web UI v2/u);
  assert.doesNotMatch(section, /Finished runs|The header lists the live runs|Alerts show as banners/u);
  for (const word of ['Map', 'Inbox', 'Panel']) {
    assert.match(section, new RegExp(String.raw`\b${word}\b`, 'iu'), word);
  }
});

void test('the status bar shows the last event and Ctrl J opens the raw log', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 1280, height: 900 } });
  const model = await page.evaluate(
    async () =>
      new Promise((resolve) => {
        const stream = new EventSource('/events');
        stream.addEventListener('message', (event) => {
          stream.close();
          resolve(JSON.parse(event.data));
        });
      }),
  );
  const { lastEvent } = model.status;
  assert.ok(lastEvent, 'the fixture has a last event');
  await page.getByRole('contentinfo').getByText(eventWords(lastEvent.text), { exact: false }).waitFor();
  const line = model.run.events.at(-1).text;
  const panel = page.getByRole('region', { name: 'Panel' });
  assert.equal(await panel.isVisible(), false, 'the Panel is closed by default');
  await page.keyboard.press('Control+j');
  await panel.getByText(line, { exact: false }).waitFor();
  assert.deepEqual(errors, []);
});

for (const width of [320, 360, 390, 430]) {
  void test(`at ${width} px the title bar has room to spare: its search button is not squeezed`, OPTIONS, async (t) => {
    const { page } = await open(t, { hash: '#map', viewport: { width, height: 740 } });
    await page.addStyleTag({ content: '.titlebar :is(a, button) { letter-spacing: 0.08em; }' });
    const search = await page.locator('#command').boundingBox();
    assert.ok(search.width >= 40, `the search button is ${search.width} px wide`);
    assert.ok((await overflow(page)).page <= 0);
  });
}

for (const hash of HASHES) {
  void test(`at 390 px #${hash} has no horizontal scroll`, OPTIONS, async (t) => {
    const { page, errors } = await open(t, { hash: `#${hash}` });
    const past = await overflow(page);
    assert.ok(past.page <= 0, `the page is ${past.page} px too wide`);
    assert.ok(past.body <= 0, `the body is ${past.body} px too wide`);
    if (!hash.startsWith('feature')) {
      assert.ok(past.view <= 0, `the view is ${past.view} px too wide`);
    }
    assert.ok(past.inspector <= 0, `the inspector is ${past.inspector} px too wide`);
    assert.ok(past.box <= 0, `the box is ${past.box} px too wide`);
    assert.deepEqual(errors, []);
  });
}

void test('below 900 px the activity bar is at the bottom, with each view on screen', OPTIONS, async (t) => {
  const { page } = await open(t);
  for await (const width of [390, 899]) {
    await page.setViewportSize({ width, height: 800 });
    const bar = await activity(page).boundingBox();
    assert.ok(bar.y > 600, `at ${width} px the bar starts at y ${bar.y}`);
    assert.ok(bar.width >= width * 0.9, `at ${width} px the bar is ${bar.width} px wide`);
    for await (const name of BAR) {
      const box = await viewLink(page, name).boundingBox();
      assert.ok(box, `${name} shows`);
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `${name} is on screen at ${width} px`);
      assert.ok(box.y >= bar.y - 1 && box.y + box.height <= 801, `${name} is in the bar`);
    }
  }
});

void test('from 900 px the activity bar stays at the left', OPTIONS, async (t) => {
  const { page } = await open(t, { viewport: { width: 900, height: 800 } });
  const bar = await activity(page).boundingBox();
  assert.ok(bar.x < 1, `x ${bar.x}`);
  assert.ok(bar.width < 100, `width ${bar.width}`);
  assert.ok(bar.height > 500, `height ${bar.height}`);
});

void test('on a phone the Inbox is the first tab and opens', OPTIONS, async (t) => {
  const { page } = await open(t);
  const inbox = await viewLink(page, 'Inbox').boundingBox();
  for await (const name of BAR.filter((other) => other !== 'Inbox')) {
    const box = await viewLink(page, name).boundingBox();
    assert.ok(inbox.x < box.x, `Inbox (x ${inbox.x}) comes before ${name} (x ${box.x})`);
  }
  await viewLink(page, 'Inbox').click();
  await page.waitForFunction(() => location.hash.startsWith('#inbox'));
});

void test('on a phone the box of a ticket is a sheet at the bottom that closes', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { hash: '#feature/312?sel=316' });
  const sheet = page.locator('.ex-box');
  await sheet.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const [box, canvas] = ['.ex-box', '.ex-canvas'].map((one) => document.querySelector(one).getBoundingClientRect());
    return Math.abs(box.bottom - canvas.bottom) <= 1;
  });
  const box = await sheet.boundingBox();
  assert.ok(box.x <= 1 && box.width >= PHONE.width - 2, `x ${box.x}, width ${box.width}`);
  const place = await page.locator('.ex-canvas').boundingBox();
  assert.ok(Math.abs(box.y + box.height - (place.y + place.height)) <= 1, `y ${box.y}, height ${box.height}`);
  assert.ok(box.height <= place.height * 0.76, `the graph shows over the box: height ${box.height}`);
  await sheet.getByRole('link', { name: 'Close' }).first().click();
  await sheet.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

void test('on a phone Execution is a list of features, and a feature opens its graph', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { hash: '#map' });
  const row = page.locator('.ex-row[data-n="312"] .ex-link');
  await row.waitFor({ state: 'visible' });
  assert.equal(await node(page, 316).count(), 0, 'the list shows no graph');
  await row.click();
  await node(page, 316).first().waitFor();
  assert.deepEqual(errors, []);
});

const withNotice = (page, { empty = false } = {}) =>
  page.addInitScript(
    ({ wipe, closedAt }) => {
      const parse = JSON.parse;
      JSON.parse = function patched(...args) {
        const value = parse.apply(this, args);
        if (value && typeof value === 'object' && Array.isArray(value.inbox)) {
          value.shipped = [{ n: 901, title: 'A merged feature', total: 2, rounds: 1, costUsd: 1.5, closedAt }];
          if (wipe) {
            value.inbox = [];
          }
        }
        return value;
      };
    },
    { wipe: empty, closedAt: new Date(Date.now() - 60e3).toISOString() },
  );

const forInfo = (page) => page.locator('#view').getByText('For information').filter({ visible: true });

async function openNotices(t, options = {}) {
  const { empty = false, ...rest } = options;
  const chromeOf = await (chrome ??= launchBrowser());
  void chromeOf;
  const root = tempDir(t, 'webui-notice-');
  cpSync(FIXTURE, root, { recursive: true });
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-notice-home-') });
  t.after(() => server.close());
  await server.loaded();
  const context = await (await chrome).newContext({ viewport: rest.viewport ?? PHONE });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await withNotice(page, { empty });
  await page.goto(`${server.url}#inbox`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, errors, server };
}

void test('at 390 px the Inbox shows the notices under the open item', OPTIONS, async (t) => {
  const { page, errors } = await openNotices(t);
  await forInfo(page).first().waitFor();
  await page.locator('#view').getByText('#901 merged').first().waitFor();
  const detail = await page.locator('.inbox-detail').first().boundingBox();
  const head = await forInfo(page).first().boundingBox();
  assert.ok(head.y >= detail.y + detail.height - 1, `section y ${head.y}, detail ends ${detail.y + detail.height}`);
  const past = await overflow(page);
  assert.ok(past.page <= 0 && past.view <= 0, `too wide: ${JSON.stringify(past)}`);
  assert.deepEqual(errors, []);
});

void test('at 390 px the notices show under "Nothing needs you" and Mark all read empties them', OPTIONS, async (t) => {
  const { page, errors } = await openNotices(t, { empty: true });
  await page.locator('#view').getByText('Nothing needs you').first().waitFor();
  await forInfo(page).first().waitFor();
  await page.locator('#view').getByRole('button', { name: 'Mark all read' }).click();
  await forInfo(page).first().waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#view').getByText('#901 merged').count(), 0);
  await page.reload();
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.locator('#view').getByText('Nothing needs you').first().waitFor();
  assert.equal(await forInfo(page).count(), 0, 'stays empty after a reload');
  assert.deepEqual(errors, []);
});

void test('at 1280 px the Inbox view does not show the notices', OPTIONS, async (t) => {
  const { page, errors } = await openNotices(t, { viewport: { width: 1280, height: 900 } });
  await page.locator('#view .inbox-row').first().waitFor();
  assert.equal(await forInfo(page).count(), 0);
  assert.deepEqual(errors, []);
});

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

let architecture = null;

async function readArchitecture() {
  const repo = makeArchitectureRepo();
  const routes = pageRoutes({ root: repo.root, orch: {}, changed() {}, saved: async () => {} });
  const api = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', done));
  try {
    const answer = await fetch(`http://127.0.0.1:${api.address().port}/codebase`);
    assert.equal(answer.status, 200);
    return await answer.text();
  } finally {
    api.closeAllConnections();
    api.close();
    repo.cleanup();
  }
}

function capture(root) {
  const dir = path.join(root, '.claude', 'journeys');
  const map = {
    ...MAP,
    places: MAP.places.map((one) => Object.assign(structuredClone(one), { controls: 0, gaps: [], spots: [] })),
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Journeys</title>');
  writeFileSync(
    path.join(dir, 'map.json'),
    JSON.stringify({
      kinds: [{ id: 'web-pc', name: 'PC web', target: true }],
      schemes: ['dark', 'light'],
      maps: { 'web-pc-dark': map, 'web-pc-light': map },
    }),
  );
}

const planTicket = (n, blockedBy = []) => ({
  id: `t${n}`,
  title: `Made-up ticket ${n}`,
  body: '## What to build\n\nA thing.\n\n## Acceptance criteria\n\n- [ ] It works\n\n## Test seam\n\nNone.',
  model: 'Tier 2',
  why: 'A small change.',
  blockedBy,
});

const PLAN_TURN =
  init +
  asks({
    questions: [],
    draft: {
      title: 'Save the board layout',
      body: '## Storage rules\n\nOne file.',
      tickets: [planTicket(1), planTicket(2, ['t1']), planTicket(3, ['t2']), planTicket(4)],
    },
  }) +
  result();

async function touchPage(t, { plan = false, viewport = PHONE, screen = viewport } = {}) {
  architecture ??= readArchitecture();
  const body = await architecture;
  const root = tempDir(t, 'webui-pinch-');
  cpSync(FIXTURE, root, { recursive: true });
  capture(root);
  const home = tempDir(t, 'webui-pinch-home-');
  const server = await startServer({
    root,
    port: 0,
    home,
    exec,
    spawn: plan ? fakeClaude([PLAN_TURN]).spawn : spawn,
    journeysOwn: true,
  });
  t.after(() => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const context = await (
    await (chrome ??= launchBrowser())
  ).newContext({
    viewport,
    screen,
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(
    (at) => at.pathname === '/codebase',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body }),
  );
  const cdp = await context.newCDPSession(page);
  const go = async (hash) => {
    await page.goto(`${url}/${hash}`);
    await page.waitForSelector('body[data-ready]', { state: 'attached' });
  };
  const post = async (route, data) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(20e3),
    });
    assert.equal(response.status, 200, route);
    return response.json();
  };
  return { page, errors, cdp, go, post, home };
}

const settle = async (page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await sleep(350);
};

async function twoFingers({ page, cdp }, from, to) {
  const points = (share) =>
    from.map((start, i) => ({
      id: i + 1,
      x: start.x + (to[i].x - start.x) * share,
      y: start.y + (to[i].y - start.y) * share,
    }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0).slice(0, 1) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
  for await (const step of [1, 2, 3, 4, 5, 6]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(step / 6) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(page);
}

const row = (at, gap) => [
  { x: at.x - gap / 2, y: at.y },
  { x: at.x + gap / 2, y: at.y },
];
const apartAt = (touch, at) => twoFingers(touch, row(at, 60), row(at, 200));
const togetherAt = (touch, at) => twoFingers(touch, row(at, 200), row(at, 60));
const slideAt = (touch, at) => twoFingers(touch, row(at, 80), row({ x: at.x + 70, y: at.y + 50 }, 80));
const stillOn = (touch, at) => {
  const side = at.x > PHONE.width / 2 ? -1 : 1;
  const beside = (gap) => ({ x: at.x + side * gap, y: at.y });
  return twoFingers(touch, [beside(40), at], [beside(130), at]);
};

const middleOfFirst = async (locator) => {
  await locator.first().waitFor({ state: 'attached' });
  const found = await locator.evaluateAll((all) => {
    for (const el of all) {
      const box = el.getBoundingClientRect();
      const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      if (el.contains(document.elementFromPoint(at.x, at.y))) {
        return at;
      }
    }
    return null;
  });
  assert.ok(found, `nothing of ${locator} can be touched`);
  return found;
};

const wheelToLimit = async (page, locator, deltaY) => {
  await locator.evaluate((el, delta) => {
    const box = el.getBoundingClientRect();
    const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    for (let i = 0; i < 400; i += 1) {
      el.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: delta, bubbles: true, cancelable: true }));
    }
  }, deltaY);
  await settle(page);
};

const scaleIn = async (locator) =>
  Number(/scale\(([\d.e-]+)\)/u.exec(await locator.evaluate((el) => el.style.transform))?.[1]);
const percentIn = async (page) =>
  Number.parseInt(await page.locator('output[aria-label="Scale"]').first().textContent(), 10);
const moved = (locator) => locator.evaluate((el) => el.style.transform);

async function zoomsAndKeepsLimits({ touch, surface, scale, near = 1.2 }) {
  const { page } = touch;
  await settle(page);
  const at = await middleOfFirst(surface);
  const start = await scale();
  await apartAt(touch, at);
  const wider = await scale();
  assert.ok(wider > start, `apart zooms in: ${start} to ${wider}`);
  await togetherAt(touch, at);
  const narrower = await scale();
  assert.ok(narrower < wider, `together zooms out: ${wider} to ${narrower}`);
  await wheelToLimit(page, surface, -10);
  const most = await scale();
  await apartAt(touch, at);
  assert.ok((await scale()) <= most * near, `past the wheel limit ${most}: ${await scale()}`);
  await wheelToLimit(page, surface, 10);
  const least = await scale();
  await togetherAt(touch, at);
  assert.ok((await scale()) >= least / near, `under the wheel limit ${least}: ${await scale()}`);
}

void test('two fingers zoom and move Architecture, within the limits of the wheel', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#codebase');
  const canvas = page.locator('#view .cb-canvas');
  await canvas.waitFor();
  await zoomsAndKeepsLimits({ touch, surface: canvas, scale: () => percentIn(page) });
  await go('#codebase');
  await canvas.waitFor();
  await settle(page);
  const before = await canvas.screenshot();
  await slideAt(touch, await middleOfFirst(canvas));
  assert.equal(before.equals(await canvas.screenshot()), false, 'two fingers move the map');
  assert.deepEqual(errors, []);
});

void test('a pinch on Architecture picks no place when the fingers lift', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#codebase');
  const canvas = page.locator('#view .cb-canvas');
  const at = await middleOfFirst(canvas);
  await settle(page);
  const hash = await page.evaluate(() => location.hash);
  await apartAt(touch, at);
  await togetherAt(touch, at);
  await stillOn(touch, at);
  assert.equal(await page.evaluate(() => location.hash), hash);
  assert.deepEqual(errors, []);
});

void test('two fingers zoom and move UX, within the limits of the wheel', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#design');
  const stage = page.locator('#view .dz-stage');
  const world = page.locator('#view .dz-world');
  await page.locator('#view .dz-place').first().waitFor({ state: 'attached' });
  await zoomsAndKeepsLimits({ touch, surface: stage, scale: () => scaleIn(world) });
  const before = await moved(world);
  await slideAt(touch, await middleOfFirst(stage));
  assert.notEqual(await moved(world), before, 'two fingers move the map');
  assert.deepEqual(errors, []);
});

void test('a pinch on UX picks no place when the fingers lift', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#design');
  const places = page.locator('#view .dz-place');
  await places.first().waitFor({ state: 'attached' });
  await settle(page);
  const hash = await page.evaluate(() => location.hash);
  await stillOn(touch, await middleOfFirst(places));
  await togetherAt(touch, await middleOfFirst(places));
  assert.equal(await page.evaluate(() => location.hash), hash);
  assert.equal(await page.locator('#view .dz-place[data-picked]').count(), 0);
  assert.deepEqual(errors, []);
});

void test('a pinch on the UX seated in a feature picks no row of what was agreed', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#feature/12?lens=story');
  await page.evaluate(async () => {
    const { setExtras } = await import('/v2/shell/seat.mjs');
    const { contractItems } = await import('/v2/views/contract/contract-items.mjs');
    const { render } = await import('/v2/views/design/design.mjs');
    const impact = {
      story: { text: '', stories: [] },
      places: [{ id: 'plan', change: 'extend', note: 'A box for the idea.' }],
      ways: [],
      screens: [],
    };
    const el = document.createElement('div');
    el.id = 'host';
    el.className = 'ct-host';
    Object.assign(el.style, { position: 'fixed', inset: '0', zIndex: '99', background: 'black' });
    document.body.append(el);
    const picked = [];
    globalThis.picked = picked;
    const held = { at: null };
    const show = () => {
      setExtras('design', {
        key: 'pinch',
        impact,
        items: contractItems(impact).story,
        held,
        title: 'UX',
        lead: 'As a reader',
        top: () => [],
        foot: () => [],
        onPick: (one) => picked.push(one?.key ?? null),
      });
      return render(el, null, { redraw: show });
    };
    await show();
  });
  const agreed = page.locator('#host .dz-place[data-agreed]');
  const world = page.locator('#host .dz-world');
  await agreed.first().waitFor({ state: 'attached' });
  await settle(page);
  const start = await scaleIn(world);
  await stillOn(touch, await middleOfFirst(agreed));
  assert.ok((await scaleIn(world)) > start, 'the seated map zooms');
  assert.deepEqual(await page.evaluate(() => globalThis.picked), []);
  assert.equal(await page.locator('#host .ct-list [aria-pressed="true"]').count(), 0);
  assert.deepEqual(errors, []);
});

void test('on Execution two fingers apart open a feature and together go back to the list', OPTIONS, async (t) => {
  const touch = await touchPage(t);
  const { page, errors, go } = touch;
  await go('#map');
  const feature = page.locator('.ex-row[data-n="312"]');
  await feature.locator('.ex-link').waitFor();
  await apartAt(touch, await middleOfFirst(feature));
  await page.waitForFunction(() => location.hash.startsWith('#feature/312'));
  await node(page, 316).first().waitFor();
  await settle(page);
  assert.doesNotMatch(await page.evaluate(() => location.hash), /sel=/u, 'no card is picked');
  await togetherAt(touch, await middleOfFirst(node(page, 316)));
  await page.waitForFunction(() => location.hash === '#map' || location.hash === '');
  await feature.locator('.ex-link').waitFor();
  assert.deepEqual(errors, []);
});

async function planned(t) {
  const touch = await touchPage(t, { plan: true });
  const { id } = await touch.post('/plan', { idea: IDEA });
  return { ...touch, id };
}

void test('two fingers zoom and move the ticket graph of Plan and pick no card', OPTIONS, async (t) => {
  const touch = await planned(t);
  const { page, errors, go, id } = touch;
  await go(`#plan/${id}?tab=tickets`);
  const canvas = page.locator('#view .canvas').filter({ visible: true });
  const stage = canvas.locator('.stage');
  const cards = stage.locator('.node, .mini');
  await cards.first().waitFor({ state: 'attached' });
  await settle(page);
  const state = async () => ({
    hash: await page.evaluate(() => location.hash),
    current: await stage.locator('[aria-current="true"]').evaluateAll((all) => all.map((one) => one.dataset.n)),
  });
  const before = await state();
  const scale = await scaleIn(stage);
  await stillOn(touch, await middleOfFirst(cards));
  assert.ok((await scaleIn(stage)) > scale, 'apart zooms in');
  await togetherAt(touch, await middleOfFirst(canvas));
  assert.deepEqual(await state(), before);
  await zoomsAndKeepsLimits({ touch, surface: canvas, scale: () => scaleIn(stage), near: 1.01 });
  const at = await moved(stage);
  await slideAt(touch, await middleOfFirst(canvas));
  assert.notEqual(await moved(stage), at, 'two fingers move the graph');
  assert.deepEqual(errors, []);
});

async function signed(t, more = {}) {
  const touch = await planned(t);
  const file = path.join(touch.home, '.claude', 'swarm-plan', `${touch.id}.json`);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, impact: { ...leanImpact(), ...more } }));
  return touch;
}

void test('two fingers zoom the Architecture seated in a plan', OPTIONS, async (t) => {
  const touch = await signed(t);
  const { page, errors, go, id } = touch;
  await go(`#plan/${id}?tab=code`);
  const canvas = page.locator('#view .cb-canvas').filter({ visible: true });
  await canvas.waitFor();
  await settle(page);
  const start = await percentIn(page);
  await apartAt(touch, await middleOfFirst(canvas));
  assert.ok((await percentIn(page)) > start, 'apart zooms in');
  assert.equal(await page.locator('#view .ct-list [aria-pressed="true"]').count(), 0);
  assert.deepEqual(errors, []);
});

void test('two fingers zoom the UX seated in a plan', OPTIONS, async (t) => {
  const touch = await signed(t);
  const { page, errors, go, id } = touch;
  await go(`#plan/${id}?tab=story`);
  const stage = page.locator('#view .dz-stage').filter({ visible: true });
  const world = page.locator('#view .dz-world');
  await page.locator('#view .dz-place').first().waitFor({ state: 'attached' });
  await settle(page);
  const start = await scaleIn(world);
  await apartAt(touch, await middleOfFirst(stage));
  assert.ok((await scaleIn(world)) > start, 'apart zooms in');
  assert.equal(await page.locator('#view .ct-list [aria-pressed="true"]').count(), 0);
  assert.deepEqual(errors, []);
});

const EVERY_VIEW =
  'home codebase design ui inbox plan map feature/312 feature/312?sel=316 agents health insights guide remote'.split(
    ' ',
  );
const TOUCH_SIZES = [
  { width: 360, height: 740 },
  { width: 390, height: 800 },
  { width: 844, height: 390 },
  { width: 932, height: 430 },
];
const TABLETS = [
  { viewport: { width: 744, height: 1133 } },
  { viewport: { width: 820, height: 1180 } },
  { viewport: { width: 1180, height: 820 } },
  { viewport: { width: 1180, height: 420 }, screen: { width: 1180, height: 820 } },
];
const BARS = '.titlebar, .activity, .ex-head, .cb-head, .dz-head, .ui-head, .ag-head, .banner, .ex-warn';

function touchHelpers() {
  globalThis.says = (el) => `${el.tagName}.${el.className} "${el.textContent.trim().slice(0, 30)}"`;
  globalThis.inside = (el) => {
    const { left, right, width } = el.getBoundingClientRect();
    return width === 0 || (left >= -1 && right <= innerWidth + 1);
  };
  globalThis.reach = (el) => {
    const { height } = el.getBoundingClientRect();
    const past = getComputedStyle(el, '::after');
    const more = past.position === 'absolute' && past.content !== 'none' ? -2 * parseFloat(past.top) : 0;
    return height + Math.max(0, more || 0);
  };
}

const touchFaults = async (page, bars) => {
  await page.evaluate(touchHelpers);
  return page.evaluate((within) => {
    const { says, inside, reach } = globalThis;
    const buttons = [...document.querySelectorAll('button, a.button, select')]
      .filter((el) => el.checkVisibility() && el.closest(within))
      .filter((el) => reach(el) < 43.5);
    const fields = [...document.querySelectorAll('input, textarea, select')]
      .filter((el) => !['checkbox', 'radio', 'range', 'file'].includes(el.type))
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16);
    const view = document.querySelector('#view');
    const outside = [...document.querySelectorAll('.titlebar *, dialog[open] button, .orbit-win button')].filter(
      (el) => el.checkVisibility() && !inside(el),
    );
    return {
      page: Math.max(0, document.scrollingElement.scrollWidth - innerWidth),
      view: Math.max(0, view.scrollWidth - view.clientWidth),
      low: buttons.map(says),
      small: fields.map(says),
      outside: outside.map(says),
    };
  }, bars);
};

const NO_FAULT = { page: 0, view: 0, low: [], small: [], outside: [] };

for (const viewport of TOUCH_SIZES) {
  const at = `${viewport.width} by ${viewport.height}`;
  void test(`at ${at} each view fits, and its buttons and fields are made for a finger`, OPTIONS, async (t) => {
    const { page, errors, go } = await touchPage(t, { viewport });
    for await (const view of EVERY_VIEW) {
      await go(`#${view}`);
      await settle(page);
      assert.deepEqual(await touchFaults(page, BARS), NO_FAULT, view);
    }
    assert.deepEqual(errors, []);
  });
}

void test('the command box is a magnifier on a phone, and its words show at the desk', OPTIONS, async (t) => {
  const { page, errors, go } = await touchPage(t, { viewport: PHONE });
  await go('#map');
  const command = page.locator('#command');
  assert.equal(await command.locator('svg').isVisible(), true);
  assert.equal(await command.locator('span').isVisible(), false);
  await page.getByRole('button', { name: 'Go to a ticket or run a command' }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await command.locator('span').waitFor();
  assert.equal(await command.locator('svg').isVisible(), false);
  assert.deepEqual(errors, []);
});

void test('a large phone on its side keeps the bar at the bottom and the Delamain sheet', OPTIONS, async (t) => {
  const { page, errors, go } = await touchPage(t, { viewport: { width: 932, height: 430 } });
  await go('#map');
  const bar = await activity(page).boundingBox();
  assert.ok(bar.y > 350 && bar.width > 800, JSON.stringify(bar));
  await page.locator('.brand-open').tap();
  await page.locator('.here-sheet[open]').waitFor();
  assert.deepEqual(errors, []);
});

for (const { viewport, screen } of TABLETS) {
  const at = `${viewport.width} by ${viewport.height}${screen ? ', with the keyboard up' : ''}`;
  void test(`a tablet at ${at} has the layout of a desktop, and each view fits`, OPTIONS, async (t) => {
    const { page, errors, go } = await touchPage(t, { viewport, screen });
    await go('#map');
    const bar = await activity(page).boundingBox();
    assert.ok(bar.x < 1 && bar.width < 100, JSON.stringify(bar));
    assert.equal(await page.locator('.brand-open').isVisible(), false);
    for await (const view of EVERY_VIEW) {
      await go(`#${view}`);
      await settle(page);
      const { page: past, outside } = await touchFaults(page, BARS);
      assert.deepEqual({ past, outside }, { past: 0, outside: [] }, view);
    }
    assert.deepEqual(errors, []);
  });
}

const OPENERS = {
  'the Delamain sheet': ['#map', (page) => page.locator('.brand-open').tap()],
  'the command box': ['#map', (page) => page.locator('#command').tap()],
  'the provider menu': ['#map', (page) => page.locator('#status-provider').tap()],
  'the Run settings': ['#feature/312', (page) => page.locator('.ex-head [title="Run settings"]').tap()],
  'the Delegate dialog': ['#feature/330', (page) => page.getByRole('button', { name: 'Delegate' }).first().tap()],
};

for (const viewport of [PHONE, { width: 844, height: 390 }]) {
  void test(`at ${viewport.width} px each button of a sheet or a dialog can be reached`, OPTIONS, async (t) => {
    const { page, errors, go } = await touchPage(t, { viewport });
    for await (const [name, [hash, openIt]] of Object.entries(OPENERS)) {
      await page.goto('about:blank');
      await go(hash);
      await settle(page);
      await openIt(page);
      await settle(page);
      const { found, lost } = await page.evaluate(() => {
        const box = [...document.querySelectorAll('dialog[open], [popover]:popover-open, details[open]')].at(-1);
        const buttons = [...(box?.querySelectorAll('button, a.button, input, select') ?? [])];
        const shown = buttons.filter((el) => el.checkVisibility());
        const past = shown.filter((el) => {
          el.scrollIntoView({ block: 'nearest' });
          const { top, bottom, left, right } = el.getBoundingClientRect();
          return top < -1 || left < -1 || bottom > innerHeight + 1 || right > innerWidth + 1;
        });
        return { found: shown.length, lost: past.map((el) => el.textContent.trim() || el.getAttribute('aria-label')) };
      });
      assert.ok(found > 0, `${name} opens`);
      assert.deepEqual(lost, [], name);
    }
    assert.deepEqual(errors, []);
  });
}

const KEYBOARD_LEFT = 400;

const openKeyboard = (page, height = KEYBOARD_LEFT) =>
  page.evaluate((left) => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => left });
    visualViewport.dispatchEvent(new Event('resize'));
  }, height);

const closeKeyboard = (page) =>
  page.evaluate(() => {
    Reflect.deleteProperty(visualViewport, 'height');
    visualViewport.dispatchEvent(new Event('resize'));
  });

async function staysAbove(page, parts) {
  await openKeyboard(page);
  await settle(page);
  for await (const [name, part] of Object.entries(parts)) {
    const box = await part.boundingBox();
    assert.ok(box, `${name} shows`);
    assert.ok(box.y >= 0 && box.y + box.height <= KEYBOARD_LEFT, `${name} is from ${box.y} to ${box.y + box.height}`);
  }
}

void test('above the keyboard: the composer and Send of the Delamain chat', OPTIONS, async (t) => {
  const { page, errors, go } = await touchPage(t);
  await go('#map');
  await page.locator('.pet-orb').tap();
  const field = page.getByRole('textbox', { name: 'Message the agent' });
  await field.tap();
  await staysAbove(page, { field, send: page.locator('.pet-panel').getByRole('button', { name: 'Send' }) });
  await closeKeyboard(page);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('style') ?? ''), '');
  assert.deepEqual(errors, []);
});

void test('above the keyboard: the idea of a new plan, and the chat of a plan', OPTIONS, async (t) => {
  const { page, errors, go, id } = await planned(t);
  await go('#plan');
  const idea = page.locator('#plan-idea');
  await idea.tap();
  await staysAbove(page, { idea, start: page.locator('.plan-new .talk-send') });
  await go(`#plan/${id}`);
  const chat = page.locator('.plan-chat').filter({ visible: true }).last();
  const field = chat.locator('.ck-box textarea').first();
  await field.scrollIntoViewIfNeeded();
  await field.tap();
  await staysAbove(page, { field, send: chat.locator('.talk-send') });
  assert.deepEqual(errors, []);
});

void test('a picked item of what was agreed shows its title and its note as text', OPTIONS, async (t) => {
  const places = [{ id: 'plan', change: 'extend', note: 'A box for the idea.' }];
  const { page, errors, go, id } = await signed(t, { places });
  for await (const tab of ['code', 'story']) {
    await go(`#plan/${id}?tab=${tab}`);
    const item = page.locator('#view .ct-list button').first();
    await item.waitFor();
    await settle(page);
    assert.equal(await item.locator('.ct-more:visible').count(), 0, tab);
    await item.evaluate((el) => el.click());
    const text = await page.locator('#view .ct-list button[aria-pressed="true"]').first().innerText();
    const title = await page.locator('#view .ct-list button[aria-pressed="true"]').first().getAttribute('title');
    for (const line of title.split('\n')) {
      const said = line.replace(/\.$/u, '').toLowerCase();
      assert.ok(text.toLowerCase().includes(said), `${tab}: "${line}" is not in "${text}"`);
    }
  }
  assert.deepEqual(errors, []);
});

const TUNNEL = 'https://studio-pc.example.ts.net';
const OWNER = 'samantha.long-made-up-name@example-organisation.com';
const LONG_URL = 'https://studio-workstation-upstairs.tail-made-up-name.ts.net:8443/';

const remoteState = (over = {}) => ({
  on: true,
  state: 'on',
  steps: [],
  url: LONG_URL,
  login: OWNER,
  machine: 'studio-workstation-upstairs.tail-made-up-name.ts.net',
  error: null,
  devices: [{ name: 'iphone', os: 'iOS' }],
  awake: { wanted: true, held: true, error: null },
  ...over,
});

const REMOTE_PAGES = {
  on: { state: remoteState(), shows: LONG_URL },
  off: { state: remoteState({ on: false, state: 'off', url: null, devices: [] }), shows: OWNER },
  setup: {
    state: remoteState({
      state: 'setup',
      url: null,
      devices: [],
      steps: [
        { id: 'installed', state: 'done', words: 'Tailscale is installed on this PC' },
        { id: 'https', state: 'failed', words: 'Turn on HTTPS certificates', link: 'https://tailscale.com/kb' },
      ],
    }),
    shows: 'Turn on HTTPS certificates',
  },
  phone: { state: remoteState(), shows: 'You are here, on', tunnel: true },
};

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const inTurn = (items, job) => items.reduce((done, item) => done.then(() => job(item)), Promise.resolve());

async function firstEvent(url) {
  const reader = (await fetch(new URL('/events', url))).body.getReader();
  const decoder = new TextDecoder();
  const more = async (text) => {
    if (/(?:^|\n)data:[^\n]*\n\n/u.test(text)) return text;
    const { value, done } = await reader.read();
    return done ? text : more(text + decoder.decode(value, { stream: true }));
  };
  const text = await more('');
  await reader.cancel();
  return text.slice(0, text.lastIndexOf('\n\n') + 2);
}

async function sizeFits(page, [width, height], colorScheme) {
  await page.setViewportSize({ width, height });
  await settle(page);
  const past = await overflow(page);
  for (const [part, px] of Object.entries(past)) {
    assert.ok(px <= 0, `${part} scrolls ${px}px sideways at ${width}, ${colorScheme}`);
  }
}

const LOAD_MS = 30e3;
const AT_ONCE = 6;

function loadOf(page) {
  const began = Date.now();
  const pending = new Map();
  let done = 0;
  let last = 0;
  page.on('request', (request) => pending.set(request, Date.now() - began));
  for (const end of ['requestfinished', 'requestfailed']) {
    page.on(end, (request) => {
      pending.delete(request);
      done += 1;
      last = Date.now() - began;
    });
  }
  return () => {
    const waiting = [...pending].map(([request, at]) => `${new URL(request.url()).pathname} since ${at} ms`);
    return `${done} requests ended, the last at ${last} ms; still open: ${waiting.join(', ') || 'none'}`;
  };
}

function fewAtOnce(limit) {
  let free = limit;
  const queue = [];
  return async (task) => {
    if (free === 0) {
      await new Promise((resolve) => queue.push(resolve));
    } else {
      free -= 1;
    }
    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) {
        next();
      } else {
        free += 1;
      }
    }
  };
}

async function openRemote(t, options) {
  const { state, tunnel = false, viewport = PHONE, colorScheme = 'dark', hold = null } = options;
  const { hash = '#remote', prepare = null, line = {} } = options;
  const root = tempDir(t, 'webui-remote-view-');
  cpSync(FIXTURE, root, { recursive: true });
  const file = path.join(root, 'webui-data.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), remote: state }));
  prepare?.(root);
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-remote-view-home-') });
  t.after(() => server.close());
  await server.loaded();
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport, colorScheme });
  t.after(() => context.close());
  const calls = { reads: 0, posts: [] };
  const posted = Promise.withResolvers();
  let current = state;
  const remote = async (route) => {
    if (route.request().method() === 'GET') {
      calls.reads += 1;
      await route.fulfill(json(current));
      return;
    }
    const body = route.request().postDataJSON();
    calls.posts.push(body);
    posted.resolve();
    await hold;
    current = { ...current, on: body.on, state: body.on ? 'on' : 'off', url: body.on ? current.url : null };
    await route.fulfill(json(current));
  };
  const lane = fewAtOnce(AT_ONCE);
  if (tunnel) {
    await context.route(`${TUNNEL}/**`, async (route) => {
      const { pathname, search } = new URL(route.request().url());
      if (line.down) {
        await route.abort('connectionrefused');
      } else if (line.refusal) {
        await route.fulfill({ ...json({ error: line.refusal }), status: 403 });
      } else if (pathname === '/remote') {
        await remote(route);
      } else if (pathname === '/events') {
        const body = await firstEvent(server.url).catch(() => null);
        await (
          body === null ? route.abort() : route.fulfill({ status: 200, contentType: 'text/event-stream', body })
        ).catch(() => {});
      } else if (/(?:events|stream)$/u.test(pathname)) {
        await route.abort();
      } else {
        const headers = { ...route.request().headers() };
        delete headers.origin;
        delete headers.referer;
        delete headers.host;
        const url = new URL(`${pathname}${search}`, server.url).href;
        const response = await lane(() => route.fetch({ url, headers })).catch(() => null);
        await (response ? route.fulfill({ response }) : route.abort()).catch(() => {});
      }
    });
  } else {
    await context.route((url) => url.pathname === '/remote', remote);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const load = loadOf(page);
  try {
    await page.goto(new URL(hash, tunnel ? TUNNEL : server.url).href, { timeout: LOAD_MS });
    await page.waitForSelector('body[data-ready]', { state: 'attached', timeout: LOAD_MS });
  } catch (error) {
    throw new Error(`${error.message}\n${load()}`, { cause: error });
  }
  return { page, errors, calls, posted: posted.promise };
}

const remoteControlSwitch = (page) => page.locator('#view').getByRole('switch', { name: /Remote control/iu });

void test('turning Remote control on moves neither the switch nor the artwork', OPTIONS, async (t) => {
  const state = remoteState({ on: false, state: 'off' });
  const { page, errors } = await openRemote(t, { state, viewport: { width: 1440, height: 900 } });
  const input = remoteControlSwitch(page);
  const art = page.locator('#view .remote-stage .tunnel');
  const places = async () => {
    await settle(page);
    return [await input.boundingBox(), await art.boundingBox()].map(({ x, y }) => [Math.round(x), Math.round(y)]);
  };
  await page.locator('#view .remote[data-page="off"]').waitFor();
  const before = await places();
  await input.click();
  await page.locator('#view .remote[data-page="on"]').waitFor();
  assert.deepEqual(await places(), before);
  assert.deepEqual(errors, []);
});

void test('the tunnel is a cable: under a tenth of the height of the PC', OPTIONS, async (t) => {
  const { page } = await openRemote(t, { state: remoteState(), viewport: { width: 1440, height: 900 } });
  await page.locator('#view .remote[data-page="on"]').waitFor();
  const heightOf = async (part) => (await page.locator(`#view .tn-wide ${part}`).first().boundingBox()).height;
  assert.ok((await heightOf('.tn-glass')) < (await heightOf('.tn-pc')) / 10);
});

for (const [name, { state, shows, tunnel }] of Object.entries(REMOTE_PAGES)) {
  void test(`Remote control ${name} has no sideways scroll at four widths in both themes`, OPTIONS, async (t) => {
    await inTurn(['dark', 'light'], async (colorScheme) => {
      const { page, errors } = await openRemote(t, { state, tunnel, colorScheme });
      await page.locator('#view').getByText(shows).first().waitFor();
      const sizes = [
        [360, 800],
        [390, 800],
        [844, 390],
        [1440, 900],
      ];
      await inTurn(sizes, (size) => sizeFits(page, size, colorScheme));
      assert.deepEqual(errors, []);
    });
  });
}

const STEP_WORDS = [
  'Tailscale is installed on this PC',
  'Sign in to Tailscale',
  'Turn on HTTPS certificates',
  'Share Delamain with your devices',
];
const FOUR_STEPS = remoteState({
  state: 'setup',
  url: null,
  devices: [],
  steps: [
    { id: 'installed', state: 'done', words: STEP_WORDS[0] },
    { id: 'signed-in', state: 'failed', words: STEP_WORDS[1], link: 'https://tailscale.com/kb' },
    { id: 'https', state: 'failed', words: STEP_WORDS[2], link: 'https://tailscale.com/kb' },
    { id: 'serve', state: 'failed', words: STEP_WORDS[3] },
  ],
});

void test('the Remote control setup steps share one left edge, the current step too', OPTIONS, async (t) => {
  const { page, errors } = await openRemote(t, { state: FOUR_STEPS });
  const titles = STEP_WORDS.map((name) => page.locator('#view').getByRole('heading', { name, exact: true }));
  await titles[0].waitFor();
  await inTurn([390, 1440], async (width) => {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const lefts = await Promise.all(titles.map(async (title) => Math.round((await title.boundingBox()).x)));
    assert.deepEqual(
      lefts,
      Array(STEP_WORDS.length).fill(lefts[0]),
      `the steps start at ${lefts.join(', ')} at ${width}`,
    );
  });
  assert.deepEqual(errors, []);
});

const ART_CENTRES = { narrow: [0.236, 0.623, 0.887], wide: [0.18, 0.593, 0.914] };
const NARROW_UP_TO = 59 * 16;

const CAPTIONED = {
  'on with a device': {
    state: remoteState(),
    art: 'This PC and your phone, joined by a lit tunnel with light running both ways',
    captions: [
      [remoteState().machine, 'This PC'],
      ['Tailscale', 'Encrypted from this PC to your phone'],
      ['iphone', 'Connected'],
    ],
  },
  off: {
    state: REMOTE_PAGES.off.state,
    art: 'This PC and your phone, with a grey, still tunnel between them',
    captions: [
      [remoteState().machine, 'This PC'],
      ['Tailscale', 'The private tunnel'],
      ['Your phone', 'Not connected'],
    ],
  },
};

const inkOf = (locator) =>
  locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, right } = range.getBoundingClientRect();
    return { left, right };
  });

async function captionsSitUnder(page, { art, captions }, width, colorScheme) {
  const at = `at ${width}, ${colorScheme}`;
  const view = page.locator('#view');
  const box = await view.getByRole('img', { name: art, exact: true }).boundingBox();
  const centres = width <= NARROW_UP_TO ? ART_CENTRES.narrow : ART_CENTRES.wide;
  const inks = await Promise.all(
    captions.map((words) => Promise.all(words.map((text) => inkOf(view.getByText(text, { exact: true }).first())))),
  );
  const astray = captions.flatMap((words, column) =>
    words.flatMap((text, line) => {
      const { left, right } = inks[column][line];
      const miss = Math.round((left + right) / 2 - (box.x + box.width * centres[column]));
      return Math.abs(miss) > Math.max(6, box.width * 0.02) ? [`"${text}" ${miss}px`] : [];
    }),
  );
  assert.deepEqual(astray, [], `off centre ${at}: ${astray.join(', ')}`);
  for (const column of [0, 1]) {
    const end = Math.max(...inks[column].map(({ right }) => right));
    const start = Math.min(...inks[column + 1].map(({ left }) => left));
    assert.ok(end <= start, `captions ${column + 1} and ${column + 2} overlap by ${Math.round(end - start)}px ${at}`);
  }
}

for (const [name, captioned] of Object.entries(CAPTIONED)) {
  void test(`Remote control ${name}: each caption is centred under its part of the artwork`, OPTIONS, async (t) => {
    const { page, errors } = await openRemote(t, { state: captioned.state });
    await page.locator('#view').getByRole('img', { name: captioned.art, exact: true }).waitFor();
    const sizes = [
      [360, 800],
      [390, 800],
      [844, 390],
      [1440, 900],
    ];
    await inTurn(['dark', 'light'], async (colorScheme) => {
      await page.emulateMedia({ colorScheme });
      await inTurn(sizes, async (size) => {
        await sizeFits(page, size, colorScheme);
        await captionsSitUnder(page, captioned, size[0], colorScheme);
      });
    });
    assert.deepEqual(errors, []);
  });
}

const DESK = { width: 1440, height: 900 };
const SAFE_WHEN_ON = ['Only your login', 'Not on the public internet', 'Encrypted all the way', 'Closed to your Wi-Fi'];
const SAFE_IN_SETUP = ['Once it is on, only you', 'Never the public internet', 'You do each step yourself'];

const itemOf = (page, title) =>
  page
    .locator('#view')
    .getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) });

async function marksOf(page, title) {
  const ink = await inkOf(page.locator('#view').getByText(title, { exact: true }));
  return itemOf(page, title).evaluate(
    (item, left) =>
      [...item.querySelectorAll('svg')]
        .filter((svg) => {
          const box = svg.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && box.right <= left && getComputedStyle(svg).visibility === 'visible';
        })
        .map((svg) => `${svg.innerHTML} ${getComputedStyle(svg).color}`),
    ink.left,
  );
}

const marksOfAll = (page, titles) => Promise.all(titles.map((title) => marksOf(page, title)));

const showsWhole = (locator) =>
  locator.evaluate((el) => {
    const { left, top, bottom, width } = el.getBoundingClientRect();
    return [top + 2, bottom - 2].every((y) => {
      const hit = document.elementFromPoint(left + width / 2, y);
      return Boolean(hit) && (el.contains(hit) || hit.contains(el));
    });
  });

void test('each setup step and each safety line of Remote control has its mark', OPTIONS, async (t) => {
  const setup = await openRemote(t, { state: FOUR_STEPS, viewport: DESK });
  await itemOf(setup.page, STEP_WORDS[0]).waitFor();
  const steps = await marksOfAll(setup.page, STEP_WORDS);
  assert.deepEqual(
    steps.map((marks) => marks.length),
    [1, 1, 1, 1],
    'one mark before each step',
  );
  assert.equal(new Set(steps.slice(0, 3).flat()).size, 3, 'done, current and open look different');
  assert.deepEqual(steps[3], steps[2], 'the open steps look the same');
  const before = await marksOfAll(setup.page, SAFE_IN_SETUP);
  assert.deepEqual(
    before.map((marks) => marks.length),
    [1, 1, 1],
    'one mark before each line on who can get in',
  );

  const on = await openRemote(t, { state: remoteState(), viewport: DESK });
  await itemOf(on.page, SAFE_WHEN_ON[0]).waitFor();
  const checks = await marksOfAll(on.page, SAFE_WHEN_ON);
  assert.deepEqual(
    checks.map((marks) => marks.length),
    [1, 1, 1, 1],
    'one check before each safety line',
  );
  assert.equal(new Set(checks.flat()).size, 1, 'each safety line has the same check');
});

void test('at 1440 px the first screen of Remote control shows the address, Copy and the facts', OPTIONS, async (t) => {
  await inTurn(['dark', 'light'], async (colorScheme) => {
    const on = await openRemote(t, { state: remoteState(), viewport: DESK, colorScheme });
    const view = on.page.locator('#view');
    const address = view.getByText(LONG_URL, { exact: true });
    await address.waitFor();
    await settle(on.page);
    assert.ok(await showsWhole(address), `the address is below the first screen, ${colorScheme}`);
    const copy = view.getByRole('button', { name: 'Copy', exact: true });
    assert.ok(await showsWhole(copy), `Copy is below the first screen, ${colorScheme}`);
    const title = await view.getByRole('heading', { name: 'Your phone is connected' }).boundingBox();
    const control = await remoteControlSwitch(on.page).boundingBox();
    const middle = control.y + control.height / 2;
    assert.ok(control.x >= title.x + title.width, 'the switch is at the right of the title');
    assert.ok(middle > title.y - 8 && middle < title.y + title.height + 32, 'the title and the switch share a row');

    const off = await openRemote(t, { state: REMOTE_PAGES.off.state, viewport: DESK, colorScheme });
    const facts = ['Who can enter', 'What they can use', 'Public internet', 'After a restart'];
    await itemOf(off.page, facts[0]).waitFor();
    await settle(off.page);
    const shown = await Promise.all(facts.map((fact) => showsWhole(itemOf(off.page, fact))));
    assert.deepEqual(shown, [true, true, true, true], `a fact is cut on the first screen, ${colorScheme}`);
  });
});

void test('at 1440 px the setup checklist has the wide column, with each button at the right', OPTIONS, async (t) => {
  const { page } = await openRemote(t, { state: FOUR_STEPS, viewport: DESK });
  await itemOf(page, STEP_WORDS[0]).waitFor();
  await settle(page);
  const step = await itemOf(page, STEP_WORDS[0]).boundingBox();
  const safe = await itemOf(page, SAFE_IN_SETUP[0]).boundingBox();
  assert.ok(step.width >= safe.width * 1.6, `a step is ${step.width}px wide, a safety line ${safe.width}px`);
  await inTurn([STEP_WORDS[1], STEP_WORDS[2]], async (title) => {
    const item = await itemOf(page, title).boundingBox();
    const ink = await inkOf(page.locator('#view').getByText(title, { exact: true }));
    const button = await itemOf(page, title).getByRole('link').boundingBox();
    const gap = item.x + item.width - button.x - button.width;
    assert.ok(button.x >= ink.right, `the button of "${title}" is not beside its words`);
    assert.ok(gap <= 32, `the button of "${title}" is ${Math.round(gap)}px from the right edge`);
  });
});

const switchRow = (locator) =>
  locator.evaluate((input) => {
    const label = input.closest('label');
    const box = input.getBoundingClientRect();
    const walk = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    const words = [];
    while (walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      if (right > left) {
        words.push({
          text: walk.currentNode.data,
          gap: box.left - right,
          beside: top < box.bottom && bottom > box.top,
        });
      }
    }
    return words;
  });

for (const [name, state] of Object.entries({ on: remoteState(), setup: FOUR_STEPS })) {
  void test(`Remote control ${name}: each switch stays beside its word at four widths`, OPTIONS, async (t) => {
    const { page, errors } = await openRemote(t, { state });
    const switches = [remoteControlSwitch(page), page.locator('#view').getByRole('switch', { name: /awake/iu })];
    await switches[0].waitFor();
    const sizes = [
      [360, 800],
      [390, 800],
      [844, 390],
      [1440, 900],
    ];
    await inTurn(sizes, async (size) => {
      await sizeFits(page, size, 'dark');
      for (const words of await Promise.all(switches.map(switchRow))) {
        const text = words.map((word) => word.text).join(' / ');
        assert.ok(words.length > 0, `a switch has no word at ${size[0]}`);
        assert.ok(
          words.every(({ beside }) => beside),
          `the switch of "${text}" is on another line at ${size[0]}`,
        );
        const gap = Math.min(...words.map((word) => word.gap));
        assert.ok(gap >= 0 && gap <= 20, `"${text}" is ${Math.round(gap)}px from its switch at ${size[0]}`);
      }
    });
    assert.deepEqual(errors, []);
  });
}

void test('Off on the phone asks first, Cancel sends nothing, and after the turn-off it stops', OPTIONS, async (t) => {
  const { page, errors, calls } = await openRemote(t, { state: remoteState(), tunnel: true });
  const dialog = page.getByRole('alertdialog', { name: 'Turn off Remote control?' });
  await remoteControlSwitch(page).click();
  await dialog.waitFor();
  const words = await dialog.innerText();
  assert.ok(words.includes('This phone loses Delamain. You can turn it on again only at your PC.'), words);
  await dialog.getByRole('button', { name: 'Keep it on' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(calls.posts, []);

  await remoteControlSwitch(page).click();
  await dialog.getByRole('button', { name: 'Turn it off' }).click();
  await page.locator('#view').getByText('Remote control is off').first().waitFor();
  assert.deepEqual(calls.posts, [{ on: false, confirm: true }]);
  await lostNote(page).getByText('Remote control is off').waitFor();
  const { reads } = calls;
  await sleep(7000);
  assert.equal(calls.reads, reads, 'the page stops trying to connect');
  assert.deepEqual(errors, []);
});

void test('the switch works by keyboard, shows the press, and Off at the PC asks nothing', OPTIONS, async (t) => {
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const { page, errors, calls, posted } = await openRemote(t, {
    state: remoteState(),
    viewport: { width: 1440, height: 900 },
    hold,
  });
  const button = remoteControlSwitch(page);
  await button.focus();
  await page.keyboard.press('Space');
  await page.locator('#view [role="switch"][aria-busy="true"]').waitFor();
  await posted;
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.posts[0].on, false);
  assert.equal(await page.getByRole('alertdialog', { name: 'Turn off Remote control?' }).count(), 0);
  release();
  await page.locator('#view [role="switch"][aria-checked="false"]').first().waitFor();
  await page.locator('#view [role="switch"][aria-busy="true"]').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

void test('the Remote control view stops reading GET /remote when it closes', OPTIONS, async (t) => {
  const { page, calls } = await openRemote(t, { state: remoteState() });
  await page.locator('#view').getByText(LONG_URL).first().waitFor();
  const first = calls.reads;
  await sleep(7000);
  assert.ok(calls.reads >= first + 2, `${calls.reads - first} reads in 7 s`);
  await page.evaluate(() => {
    location.hash = '#home';
  });
  await sleep(500);
  const closed = calls.reads;
  await sleep(7000);
  assert.equal(calls.reads, closed);
});

const funnelRemote = () => {
  const file = path.join(FIXTURE, 'remote-funnel', 'webui-data.json');
  return JSON.parse(readFileSync(file, 'utf8')).remote;
};
const FUNNEL_SIZES = [
  { width: 390, height: 800 },
  { width: 1440, height: 900 },
];
const FUNNEL_SETUP = { state: 'setup', steps: FOUR_STEPS.steps };

for (const [name, over] of Object.entries({ off: {}, setup: FUNNEL_SETUP })) {
  void test(`the Funnel warning of the ${name} page shows whole on the first screen`, OPTIONS, async (t) => {
    const state = { ...funnelRemote(), ...over };
    assert.match(state.error.words, /Funnel/u);
    await inTurn(['dark', 'light'], (colorScheme) =>
      inTurn(FUNNEL_SIZES, async (viewport) => {
        const at = `at ${viewport.width}, ${colorScheme}`;
        const { page, errors } = await openRemote(t, { state, viewport, colorScheme });
        const alert = page.locator('#view').getByRole('alert').filter({ hasText: state.error.words });
        await alert.waitFor();
        await settle(page);
        const box = await alert.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `the warning is cut at a side ${at}`);
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, `the warning is not on the first screen ${at}`);
        assert.ok(await showsWhole(alert), `the warning is covered ${at}`);
        const clipped = await alert.evaluate((el) =>
          [el, ...el.querySelectorAll('*')].some((part) => part.clientWidth && part.scrollWidth > part.clientWidth + 1),
        );
        assert.equal(clipped, false, `the words of the warning are clipped ${at}`);
        await sizeFits(page, [viewport.width, viewport.height], colorScheme);
        assert.deepEqual(errors, []);
      }),
    );
  });
}

const TICKET_DIFF = [
  'diff --git a/src/orders/total.mjs b/src/orders/total.mjs',
  '--- a/src/orders/total.mjs',
  '+++ b/src/orders/total.mjs',
  '@@ -1 +1 @@',
  "-export const total = 'the checkout';",
  "+export const total = 'the ticket';",
].join('\n');

const withMergeTree = (root) => {
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const tree = { ...data.worktrees[0], name: 't316-merge', branch: 'ticket/316', wipRef: null };
  writeFileSync(file, JSON.stringify({ ...data, worktrees: [...data.worktrees, tree] }));
  for (const [place, words] of [
    ['', 'the checkout'],
    ['.claude/worktrees/t316-merge', 'the ticket'],
  ]) {
    mkdirSync(path.join(root, place, 'src/orders'), { recursive: true });
    writeFileSync(path.join(root, place, 'src/orders/total.mjs'), `export const total = '${words}';\n`);
  }
};

const TICKET_DETAIL = {
  brief: { title: 'Totals row', body: '', acceptance: [], blockedBy: [], blocks: [], editable: false },
  diff: { text: TICKET_DIFF, cut: false },
  transcripts: [{ round: 1, role: 'coder', path: '.claude/swarm/p200/201-coder.jsonl' }],
  uiTab: { mockup: false, failed: 0 },
};

async function openTicket(t, options = {}) {
  let root = null;
  const opened = await openRemote(t, {
    state: remoteState(),
    prepare: (dir) => {
      root = dir;
      withMergeTree(dir);
    },
    ...options,
  });
  const { page } = opened;
  await page.route(
    (url) => url.pathname === '/ticket',
    (route) => route.fulfill(json(TICKET_DETAIL)),
  );
  await page.evaluate(() => {
    location.hash = '#feature/312?sel=316';
  });
  const box = page.locator('.ex-box');
  await box.locator('summary', { hasText: 'Changes' }).click();
  await box.locator('.ex-files').waitFor();
  return { ...opened, root, box };
}

const vscodeLinks = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[href^="vscode:"]')].map((el) => el.outerHTML));

void test('through the tunnel no view of the fixture has a vscode address', OPTIONS, async (t) => {
  const { page, errors, box } = await openTicket(t, { tunnel: true });
  await box.locator('.branches').waitFor();
  assert.deepEqual(await vscodeLinks(page), [], 'the changes of the ticket');
  await box.locator('summary', { hasText: 'Transcripts' }).click();
  await box.locator('.streams a').waitFor();
  assert.deepEqual(await vscodeLinks(page), [], 'the transcripts of the ticket');
  await inTurn([...HASHES, 'home', 'codebase', 'design', 'remote'], async (hash) => {
    await page.evaluate((to) => {
      location.hash = `#${to}`;
    }, hash);
    await settle(page);
    assert.deepEqual(await vscodeLinks(page), [], hash);
  });
  assert.deepEqual(errors, []);
});

void test('through the tunnel a changed file and a transcript open in the viewer', OPTIONS, async (t) => {
  const { page, errors, box, root } = await openTicket(t, { tunnel: true });
  const fileLine = box.locator('.ex-files summary').first();
  const openButton = fileLine.getByRole('button', { name: 'Open' });
  const [at, line] = [await openButton.boundingBox(), await fileLine.boundingBox()];
  assert.ok(at.x + at.width <= line.x + line.width + 1 && at.x > line.x + line.width / 2, 'Open ends the row');
  assert.ok(at.y >= line.y - 1 && at.y + at.height <= line.y + line.height + 1, 'Open is on the line of the file');
  assert.equal(await openButton.evaluate((el) => el.scrollWidth > el.clientWidth), false, 'the word Open shows whole');
  await openButton.click();
  const viewer = page.locator('dialog.fv');
  await viewer.locator('[data-tab="changes"][aria-pressed="true"]').waitFor();
  assert.equal(await box.locator('.ex-files details[open]').count(), 0, 'Open does not unfold the row');
  await viewer.getByRole('button', { name: 'File', exact: true }).click();
  await viewer.locator('.fv-stage').getByText("'the ticket'").waitFor();
  assert.equal(await viewer.getByText("'the checkout'").filter({ visible: true }).count(), 0);
  assert.equal(await viewer.getByText('Editor').count(), 0);
  await sizeFits(page, [PHONE.width, PHONE.height], 'dark');
  await viewer.getByRole('button', { name: 'Close' }).click();

  rmSync(path.join(root, '.claude/worktrees/t316-merge'), { recursive: true });
  await openButton.click();
  await viewer.getByRole('button', { name: 'File', exact: true }).click();
  await viewer.locator('.fv-stage').getByText('The worktree t316-merge is gone').waitFor();
  assert.equal(await viewer.locator('.fv-stage').getByText("'the checkout'").count(), 0);
  await viewer.getByRole('button', { name: 'Close' }).click();

  await box.locator('summary', { hasText: 'Transcripts' }).click();
  await box.locator('.streams a').click();
  await viewer.locator('.fv-stage .fv-code').waitFor();
  assert.equal(await viewer.getAttribute('aria-label'), '.claude/swarm/p200/201-coder.jsonl');
  assert.deepEqual(errors, []);
});

void test('at the desk a changed file has no Open, and the links go to VS Code', OPTIONS, async (t) => {
  const { page, errors, box } = await openTicket(t, { viewport: { width: 1440, height: 900 } });
  assert.equal(await box.locator('.ex-files').getByRole('button', { name: 'Open' }).count(), 0);
  assert.ok((await vscodeLinks(page)).some((link) => link.includes('t316-merge') && link.includes('Open in VS Code')));
  assert.deepEqual(errors, []);
});

const SHEET_HEAD = {
  current: 'trunk',
  sha: '86b3039aa0',
  default: 'trunk',
  branches: [{ name: 'trunk', sha: '86b3039aa0' }],
};
const SHEET_FACTS = {
  status: {
    live: 2,
    agents: 3,
    free: 1,
    spendToday: 4.2,
    spendPerHour: 1.86,
    lastEvent: { t: '2026-11-29T14:32:00', ticket: 203, text: 'MERGED into parent/200' },
  },
  webui: { repo: 'example/widgets', head: SHEET_HEAD, remote: { on: true, state: 'on', devices: [] } },
};

function standInModel(facts) {
  const Native = window.EventSource;
  const patched = (data, patch = facts) => {
    const model = JSON.parse(data);
    Object.assign(model.status, patch.status);
    Object.assign(model.webui, patch.webui);
    return JSON.stringify(model);
  };
  window.EventSource = class extends Native {
    addEventListener(type, listener, options) {
      if (type !== 'message') {
        super.addEventListener(type, listener, options);
        return;
      }
      super.addEventListener(
        type,
        (event) => {
          const data = patched(event.data);
          window.pushFacts = (patch) => listener({ data: patched(data, patch) });
          listener({ data });
        },
        options,
      );
    }
  };
}

async function openSheetPage(t, { viewport = PHONE, hash = '#home', facts = SHEET_FACTS } = {}) {
  const { page, errors } = await open(t, { viewport });
  await page.addInitScript(standInModel, facts);
  await page.goto(new URL(`/?facts=1${hash}`, page.url()).href);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.waitForFunction(() => window.pushFacts);
  return { page, errors };
}

const delamainMark = (page) => page.getByRole('banner').getByRole('button', { name: /delamain/iu });
const hereDialog = (page) => page.getByRole('dialog', { name: /where you are/iu });
const sheetRow = (page, name) =>
  hereDialog(page).getByRole('button', { name }).or(hereDialog(page).getByRole('link', { name }));

async function raise(page) {
  await delamainMark(page).click();
  await hereDialog(page).waitFor();
}

const markHasFocus = (page) =>
  page.waitForFunction(() => {
    const at = document.activeElement;
    return Boolean(at?.matches('button') && at.closest('header') && /delamain/iu.test(at.textContent + at.ariaLabel));
  });

void test('at 390 px the sheet holds every fact that the bars hide', OPTIONS, async (t) => {
  const { page, errors } = await openSheetPage(t);
  await raise(page);
  assert.match(page.url(), /sheet=here/u);
  const text = await hereDialog(page).innerText();
  for (const fact of [
    /widgets/u,
    /trunk/u,
    /Runs\s*2 runs live/iu,
    /Agents\s*3/iu,
    /1 free slot/u,
    /\$4\.20/u,
    /\$1\.86\/h/u,
    /#203 Merged into parent\/200/u,
    /\bLog\b/u,
    /Remote control\s*On\b/iu,
  ]) {
    assert.match(text, fact);
  }
  assert.deepEqual(errors, []);
});

void test('the sheet updates while it is open', OPTIONS, async (t) => {
  const { page, errors } = await openSheetPage(t);
  await raise(page);
  await page.evaluate(() =>
    window.pushFacts({ status: { live: 7 }, webui: { remote: { on: false, state: 'off', devices: [] } } }),
  );
  await hereDialog(page)
    .getByText(/Remote control\s*Off/iu)
    .or(hereDialog(page).getByText(/^Off$/u))
    .first()
    .waitFor();
  assert.match(await hereDialog(page).innerText(), /Runs\s*7 runs live/iu);
  assert.deepEqual(errors, []);
});

for (const [name, label, opened] of [
  ['the repo menu', /^Repo\b/u, '#repo-menu'],
  ['the branch menu', /^Branch\b/u, '#branch-menu'],
  ['the Panel', /^Log\b/u, '#panel'],
]) {
  void test(`from the sheet ${name} opens and the sheet closes behind it`, OPTIONS, async (t) => {
    const { page, errors } = await openSheetPage(t);
    await raise(page);
    await sheetRow(page, label).click();
    await page.locator(opened).waitFor();
    await hereDialog(page).waitFor({ state: 'hidden' });
    await sleep(300);
    assert.equal(await page.locator(opened).isVisible(), true, `${name} stays open`);
    assert.doesNotMatch(page.url(), /sheet=here/u);
    assert.deepEqual(errors, []);
  });
}

void test('from the sheet Remote control opens its view', OPTIONS, async (t) => {
  const { page, errors } = await openSheetPage(t);
  await raise(page);
  await sheetRow(page, /Remote control/u).click();
  await page.waitForURL(/#remote$/u);
  await hereDialog(page).waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

for (const [way, shut] of [
  ['Escape', (page) => page.keyboard.press('Escape')],
  ['Back', (page) => page.goBack()],
  ['a tap outside', (page) => page.mouse.click(10, 10)],
  ['Close', (page) => hereDialog(page).getByRole('button', { name: 'Close', exact: true }).click()],
]) {
  void test(`${way} shuts the sheet and the focus goes back to the mark`, OPTIONS, async (t) => {
    const { page, errors } = await openSheetPage(t);
    await raise(page);
    await shut(page);
    await hereDialog(page).waitFor({ state: 'hidden' });
    await markHasFocus(page);
    assert.match(page.url(), /#home$/u);
    assert.deepEqual(errors, []);
  });
}

void test('each row of the sheet that opens something is at least 44 px high', OPTIONS, async (t) => {
  const { page } = await openSheetPage(t);
  await raise(page);
  for await (const name of [/^Repo\b/u, /^Branch\b/u, /^Log\b/u, /Remote control/u]) {
    const box = await sheetRow(page, name).boundingBox();
    assert.ok(box.height >= 43.5, `${name} is ${box.height} px high`);
  }
});

void test('from 900 px the Delamain mark is no button and the title bar has the Remote mark', OPTIONS, async (t) => {
  const { page, errors } = await openSheetPage(t, { viewport: { width: 900, height: 800 } });
  const banner = page.getByRole('banner');
  assert.equal(await delamainMark(page).count(), 0);
  const link = banner.getByRole('link', { name: /Remote control\W+on\b/iu });
  await link.waitFor();
  const past = await banner.evaluate((el) => ({
    bar: el.scrollWidth - el.clientWidth,
    page: document.scrollingElement.scrollWidth - innerWidth,
    last: Math.max(...[...el.children].map((child) => child.getBoundingClientRect().right)) - innerWidth,
  }));
  assert.ok(past.bar <= 0 && past.page <= 0 && past.last <= 0.5, JSON.stringify(past));
  await link.click();
  await page.waitForURL(/#remote$/u);
  assert.deepEqual(errors, []);
});

void test('the Delamain mark pulses only while a run is live', OPTIONS, async (t) => {
  const { page } = await openSheetPage(t);
  const running = () => delamainMark(page).evaluate((el) => el.parentElement.getAnimations({ subtree: true }).length);
  assert.ok((await running()) > 0, 'it pulses with two runs live');
  await page.evaluate(() => window.pushFacts({ status: { live: 0 } }));
  await sleep(500);
  assert.equal(await running(), 0, 'it rests with no run live');
});

const lostNote = (page) => page.getByRole('region', { name: 'Connection to your PC' });
const tryNow = (page) => lostNote(page).getByRole('button', { name: 'Try now' });

async function openDesk(t, hash, { setup = async () => {} } = {}) {
  const root = tempDir(t, 'webui-restart-');
  cpSync(FIXTURE, root, { recursive: true });
  const earlier = new Date('2000-01-01T00:00:00Z');
  for (const file of ['p100.json', 'p100.log']) {
    utimesSync(path.join(root, '.claude', 'swarm', file), earlier, earlier);
  }
  const home = tempDir(t, 'webui-restart-home-');
  const start = (port) => startServer({ root, port, exec, spawn, home });
  let server = await start(0);
  t.after(() => server.close());
  await server.loaded();
  const { url } = server;
  const context = await (await (chrome ??= launchBrowser())).newContext({ viewport: DESK });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.streams = [];
    const Native = globalThis.EventSource;
    globalThis.EventSource = class extends Native {
      constructor(...args) {
        super(...args);
        globalThis.streams.push(this);
      }
    };
  });
  await setup(page);
  await page.goto(`${url}${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return {
    page,
    errors,
    root,
    stop: () => server.close(),
    start: async () => {
      server = await start(Number(new URL(url).port));
    },
    streams: () =>
      page.evaluate(() => globalThis.streams.map(({ url: at, readyState }) => ({ url: at, open: readyState !== 2 }))),
  };
}

void test(
  'after a restart of Delamain the page shows new data with no reload, and the draft stays',
  OPTIONS,
  async (t) => {
    const { page, errors, root, stop, start, streams } = await openDesk(t, '#map');
    const old = 'Swarm Web UI v2: Map and Feature views';
    const draft = page.getByRole('textbox', { name: 'Message the agent' });
    await page.getByRole('button', { name: 'Open the agent' }).press('Enter');
    await draft.fill('A half-written question');
    await page.locator('#view').getByText(old).first().waitFor();
    await stop();
    await lostNote(page).getByText('Delamain is not running').waitFor();
    await page.locator('#view').getByText(old).first().waitFor();
    await page.locator('#refresh').click();
    await page.locator('.toast').getByText('refresh did not run. Delamain is not running.').waitFor();
    const file = path.join(root, 'webui-data.json');
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll(old, 'A title from after the restart'));
    await start();
    await page.locator('#view').getByText('A title from after the restart').first().waitFor();
    await lostNote(page).waitFor({ state: 'hidden' });
    assert.equal(await draft.inputValue(), 'A half-written question');
    const all = await streams();
    assert.equal(all.filter((one) => one.open).length, 1, 'one stream is open');
    assert.ok(all.length > 1, 'the page was not loaded again');
    assert.deepEqual(errors, []);
  },
);

void test('the chosen run of a feature is followed again after a restart', OPTIONS, async (t) => {
  const { page, stop, start, streams } = await openDesk(t, '#feature/100', {
    setup: (one) => one.clock.install(),
  });
  const keyed = async () => (await streams()).filter((one) => one.open && one.url.endsWith('/events?key=p100'));
  await page.waitForFunction(() => globalThis.streams.at(-1).url.endsWith('key=p100'));
  const before = (await streams()).length;
  await page.clock.pauseAt(Date.now() + 1000);
  await stop();
  await page.waitForFunction(() => globalThis.streams.at(-1).readyState === 2);
  await start();
  await page.clock.runFor(1000);
  await page.waitForFunction(
    (count) => globalThis.streams.length > count && globalThis.streams.at(-1).readyState === 1,
    before,
  );
  assert.equal((await keyed()).length, 1);
  assert.equal(await lostNote(page).isVisible(), false, 'a gap under 3 s shows no strip');
});

void test('unlocked after a long time, the page opens a new stream at once and holds one', OPTIONS, async (t) => {
  const { page, streams } = await openDesk(t, '#map', { setup: (one) => one.clock.install() });
  const locked = await streams();
  assert.equal(locked.filter((one) => one.open).length, 1);
  await page.clock.setSystemTime(Date.now() + 10 * 60e3);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const shown = await streams();
  assert.equal(shown.length, locked.length + 1);
  assert.equal(shown.filter((one) => one.open).length, 1);
});

void test('on the phone the strip says that the PC cannot be reached, and goes when it is back', OPTIONS, async (t) => {
  const line = { down: false };
  const { page, errors, calls } = await openRemote(t, { state: remoteState(), tunnel: true, line });
  const strip = lostNote(page);
  assert.equal(await strip.isVisible(), false);
  line.down = true;
  await strip.getByText('Your PC cannot be reached').waitFor();
  await strip.getByText(/Read only, as of \d\d:\d\d\./u).waitFor();
  await strip.getByText(/Next try in \d+ s\./u).waitFor();
  assert.equal(await strip.getByRole('status').textContent(), 'Your PC cannot be reached');
  const box = await strip.boundingBox();
  const title = await page.locator('.titlebar').boundingBox();
  const button = await tryNow(page).boundingBox();
  assert.ok(box.height >= 56 && box.width === PHONE.width, `the strip is ${box.width} by ${box.height}`);
  assert.ok(Math.abs(box.y - title.y - title.height) <= 1, 'the strip is under the title bar');
  assert.ok(button.height >= 40, `Try now is ${button.height}px high`);
  await inTurn(
    [
      [360, 800],
      [390, 800],
      [844, 390],
      [1440, 900],
    ],
    (size) => sizeFits(page, size, 'dark'),
  );
  await page.setViewportSize(PHONE);
  await page.locator('#view').getByRole('switch', { name: /awake/iu }).click();
  await page.locator('.toast').getByText('did not run. Your PC cannot be reached.').waitFor();
  assert.deepEqual(calls.posts, [], 'nothing is sent while the PC is away');
  line.down = false;
  await tryNow(page).click();
  await strip.getByText('Your PC is back').waitFor();
  await strip.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

void test('a chat that is open on the phone starts under the strip', OPTIONS, async (t) => {
  const line = { down: false };
  const { page } = await openRemote(t, { state: remoteState(), tunnel: true, line });
  await page.evaluate(() => {
    const inspector = document.querySelector('#inspector');
    inspector.hidden = false;
    inspector.textContent = 'A chat';
  });
  const inspector = page.locator('#inspector');
  const title = await page.locator('.titlebar').boundingBox();
  assert.ok(Math.abs((await inspector.boundingBox()).y - title.y - title.height) <= 1);
  line.down = true;
  await lostNote(page).getByText('Your PC cannot be reached').waitFor();
  const strip = await lostNote(page).boundingBox();
  const box = await inspector.boundingBox();
  const status = await page.locator('.statusbar').boundingBox();
  assert.ok(Math.abs(box.y - strip.y - strip.height) <= 1, 'the strip does not cover the head of the chat');
  assert.ok(Math.abs(box.y + box.height - status.y) <= 1, 'the chat ends at the status bar');
  assert.equal(box.width, PHONE.width);
});

void test('a 403 says that Remote control is off and stops the tries until Try again', OPTIONS, async (t) => {
  const line = { refusal: null };
  const { page, errors } = await openRemote(t, { state: remoteState(), tunnel: true, line });
  let asked = 0;
  page.on('request', (request) => {
    asked += Number(new URL(request.url()).pathname === '/events');
  });
  const strip = lostNote(page);
  line.refusal = 'Remote control is off.';
  await strip.getByText('Remote control is off').waitFor();
  await strip.getByText('Turn it on again at your PC.').waitFor();
  const stopped = asked;
  await sleep(4000);
  assert.equal(asked, stopped, 'no new try');
  line.refusal = 'Only the owner can open Delamain through Tailscale.';
  await strip.getByRole('button', { name: 'Try again' }).click();
  await strip.getByText('This login may not enter').waitFor();
  line.refusal = null;
  await strip.getByRole('button', { name: 'Try again' }).click();
  await strip.getByText('Your PC is back').waitFor();
  assert.deepEqual(errors, []);
});

void test('a phone that is offline says so, with no button', OPTIONS, async (t) => {
  const line = { down: false };
  const { page } = await openRemote(t, { state: remoteState(), tunnel: true, line });
  line.down = true;
  await page.context().setOffline(true);
  await lostNote(page).getByText('This phone is offline').waitFor();
  assert.equal(await lostNote(page).getByRole('button').count(), 0);
  line.down = false;
  await page.context().setOffline(false);
  await lostNote(page).getByText('Your PC is back').waitFor();
});

void test('opened as an app, the title bar is clear of the notch, upright and on its side', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { hash: '#map' });
  const cdp = await page.context().newCDPSession(page);
  const bar = page.locator('.titlebar');
  const plain = await bar.boundingBox();
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59 } });
  await settle(page);
  const tops = await bar.evaluate((el) =>
    [...el.children].filter((kid) => kid.offsetWidth > 0).map((kid) => kid.getBoundingClientRect().top),
  );
  assert.ok(Math.min(...tops) >= 59, `a part of the title bar starts at ${Math.min(...tops)}`);
  assert.equal((await bar.boundingBox()).height, plain.height + 59, 'the ground goes up behind the notch');
  const view = await page.locator('#view').boundingBox();
  assert.ok(view.y >= plain.height + 59);

  await page.setViewportSize({ width: 844, height: 390 });
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 59, right: 59 } });
  await settle(page);
  const sides = await bar.evaluate((el) =>
    [...el.children]
      .filter((kid) => kid.offsetWidth > 0)
      .map((kid) => kid.getBoundingClientRect())
      .map(({ left, right }) => [left, right]),
  );
  assert.ok(Math.min(...sides.map(([left]) => left)) >= 59);
  assert.ok(Math.max(...sides.map(([, right]) => right)) <= 844 - 59);
  assert.deepEqual(errors, []);
});
