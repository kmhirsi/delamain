import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
import { removeLater } from '../../fixtures/remove-later.mjs';

const HERE = import.meta.dirname;
const REPO = path.join(HERE, '..', '..', '..', '..');
const FIXTURE = path.join(HERE, '../..', 'fixtures', 'webui');
const V1 = ['webui', 'html'].join('.');
const BAR = ['Execution', 'Inbox', 'Planning', 'Agents', 'Insights', 'Health', 'Architecture'];
const HASHES = ['map', 'feature/312', 'feature/312?sel=316', 'inbox', 'plan', 'agents', 'insights', 'health'];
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
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url}${hash}`);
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

async function touchPage(t, { plan = false } = {}) {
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
    viewport: PHONE,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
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

async function signed(t) {
  const touch = await planned(t);
  const file = path.join(touch.home, '.claude', 'swarm-plan', `${touch.id}.json`);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, impact: leanImpact() }));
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
