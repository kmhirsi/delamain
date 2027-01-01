import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const TITLES = { design: 'UX' };
const VIEWS = [
  'home',
  'map',
  'feature',
  'inbox',
  'plan',
  'agents',
  'git',
  'machines',
  'insights',
  'health',
  'codebase',
  'design',
  'ui',
];
const BAR = [
  ['map', 'Execution'],
  ['agents', 'Agents'],
  ['git', 'Git'],
  ['machines', 'Machines'],
  ['insights', 'Insights'],
  ['health', 'Health'],
];

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function fixtureCopy(t) {
  const root = tempDir(t, 'webui-v2-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

async function webui(t, { live = false } = {}) {
  const root = fixtureCopy(t);
  if (live) {
    const alive = path.join(root, '.claude', 'swarm', 'p200.alive');
    writeFileSync(alive, JSON.stringify({ pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' }));
  }
  const home = tempDir(t, 'webui-v2-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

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

async function open(t, { hash = '', theme = 'light', live = false } = {}) {
  const url = await webui(t, { live });
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: theme });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(30e3);
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) {
      errors.push(`${message.text()} ${message.location().url}`);
    }
  });
  page.on('request', (sent) => requests.push(new URL(sent.url()).pathname));
  await page.goto(`${url}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, errors, requests };
}

const says = async (page, word) => {
  const text = await page.locator('body').innerText();
  return text.match(new RegExp(String.raw`\b${word}\b`, 'giu'))?.length ?? 0;
};

const shownView = (page) => page.evaluate(() => document.querySelector('#view')?.dataset.view ?? null);

async function go(page, hash) {
  await page.evaluate(async (next) => {
    location.hash = next;
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }, hash);
}

void test('the page loads with no error and reads the view model from /events', OPTIONS, async (t) => {
  const { errors, requests } = await open(t);
  assert.ok(requests.includes('/events'), `requests: ${requests.join(' ')}`);
  assert.deepEqual(errors, []);
});

void test('each of the 4 places has an activity bar entry that opens its route', OPTIONS, async (t) => {
  const { page } = await open(t, { hash: '#health' });
  const bar = page.getByRole('navigation', { name: 'Views' });
  for await (const [view, label] of BAR) {
    const name = new RegExp(String.raw`^\s*${label}\b`, 'iu');
    await bar.getByRole('link', { name }).click();
    await page.waitForFunction((want) => location.hash.startsWith(`#${want}`), view);
  }
  for await (const [view, label] of [
    ['inbox', 'Inbox'],
    ['plan', 'Planning'],
  ]) {
    const name = new RegExp(String.raw`^\s*${label}\b`, 'iu');
    assert.equal(await bar.getByRole('link', { name }).count(), 0, `${view} is in the activity bar`);
  }
});

void test('the bell of the title bar opens the Inbox tray, which opens the Inbox view', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  const tray = page.locator('#inbox-tray');
  assert.equal(await tray.isVisible(), false);
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Inbox/u })
    .click();
  await tray.waitFor({ state: 'visible' });
  await tray.getByRole('link', { name: 'Open full page' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#inbox'));
  assert.equal(await tray.isVisible(), false);
  assert.deepEqual(errors, []);
});

void test(
  'New feature is in the Chat menu and in Ctrl K, and no button of the title bar is off',
  OPTIONS,
  async (t) => {
    const { page } = await open(t);
    const bar = page.getByRole('banner');
    assert.equal(await bar.locator('button:disabled').count(), 0);
    const planned = () => page.waitForFunction(() => location.hash.startsWith('#plan'));
    assert.equal(await bar.getByRole('link', { name: 'New feature' }).count(), 0);
    await bar.getByRole('button', { name: 'New chat with an agent' }).click();
    await page
      .locator('#chat-menu')
      .getByRole('option', { name: /^New feature/u })
      .click();
    await planned();
    await go(page, 'health');
    await page.keyboard.press('Control+k');
    await page.keyboard.type('new feature');
    await page.keyboard.press('Enter');
    await planned();
  },
);

void test('each hash route shows its view, and an unknown hash shows Home', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  for await (const view of VIEWS) {
    await go(page, view);
    await page.waitForFunction((want) => document.querySelector('#view')?.dataset.view === want, view);
    assert.equal(await shownView(page), view, `#${view} shows the ${view} view`);
  }
  await go(page, 'nope');
  await page.waitForFunction(() => document.querySelector('#view')?.dataset.view === 'home');
  assert.equal(await shownView(page), 'home', 'an unknown hash shows Home');
  assert.deepEqual(errors, []);
});

void test('a direct link to a route shows that view', OPTIONS, async (t) => {
  const map = await open(t, { hash: '#map' });
  const insights = await open(t, { hash: '#insights' });
  assert.ok((await says(insights.page, 'insights')) > (await says(map.page, 'insights')));
});

void test('each view module renders its name into the element', OPTIONS, async (t) => {
  const { page } = await open(t);
  for await (const view of VIEWS) {
    const text = await page.evaluate(async (name) => {
      const { render } = await import(
        `${new URL(document.querySelector('script[type="module"]').src).pathname.replace(/v2\/shell\/shell\.mjs$/u, '')}v2/views/${name}/${name}.mjs`
      );
      const stream = new EventSource('/events');
      const model = await new Promise((resolve) => {
        stream.addEventListener('message', (event) => resolve(JSON.parse(event.data)));
      });
      stream.close();
      const el = document.createElement('div');
      document.body.append(el);
      const nav = new Proxy(() => {}, { get: (_, key) => (key === 'then' ? undefined : nav) });
      await render(el, model, nav);
      const shown = el.textContent;
      el.remove();
      return shown;
    }, view);
    assert.match(text, new RegExp(TITLES[view] ?? view, 'iu'), `views/${view}.mjs`);
  }
});

const readBrand = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#brand');
    const icon = document.querySelector('link[rel="icon"]');
    const name = el?.querySelector('.brand-name');
    const cell = el?.querySelector('.brand-cell-h');
    return {
      iconHref: icon?.getAttribute('href'),
      iconType: icon?.getAttribute('type'),
      cells: ['.brand-cell-h', '.brand-cell-s', '.brand-cell-o'].map((s) => Boolean(el?.querySelector(s))),
      text: name?.textContent,
      transform: name ? getComputedStyle(name).textTransform : null,
      live: el?.dataset.live,
      animation: cell ? getComputedStyle(cell).animationName : null,
    };
  });

void test('the title bar shows the Delamain mark, tracked wordmark, SVG favicon and live pulse', OPTIONS, async (t) => {
  const idle = await open(t);
  assert.equal(await idle.page.title(), 'Delamain');
  const brand = await readBrand(idle.page);
  assert.match(brand.iconHref, /^(\/@[0-9a-f]{12})?\/v2\/shell\/logos\/delamain\.svg$/u);
  assert.equal(brand.iconType, 'image/svg+xml');
  assert.deepEqual(brand.cells, [true, true, true]);
  assert.equal(brand.text, 'Delamain');
  assert.equal(brand.transform, 'uppercase');
  assert.equal(brand.live, 'false');
  assert.equal(brand.animation, 'none');
  const iconRes = await idle.page.request.get(new URL(brand.iconHref, idle.page.url()).href);
  assert.equal(iconRes.status(), 200);
  assert.match(iconRes.headers()['content-type'], /^image\/svg\+xml/u);
  assert.deepEqual(idle.errors, []);

  const live = await open(t, { live: true });
  const active = await readBrand(live.page);
  assert.equal(active.live, 'true');
  assert.equal(active.animation, 'brand-pulse');
  assert.deepEqual(live.errors, []);
});

const TOKENS = {
  grey: ['#636c76', '#858d98'],
  text: ['#1f2328', '#e6edf3'],
  blue: ['#0969da', '#4493f8'],
  purple: ['#8250df', '#a371f7'],
  green: ['#1a7f37', '#3fb950'],
  amber: ['#976500', '#d29922'],
  red: ['#cf222e', '#f85149'],
  'tier-1': ['#477502', '#7dae1e'],
  'tier-2': ['#077a9a', '#1a9dc7'],
  'tier-3': ['#8b2766', '#f94cb6'],
  'brand-tier-1': ['#4c8c00', '#82c91e'],
  'brand-tier-2': ['#0891b2', '#22b8cf'],
  'brand-tier-3': ['#c2255c', '#e64980'],
  chrome: ['#eaeef2', '#010409'],
  canvas: ['#f6f8fa', '#0d1117'],
  panel: ['#ffffff', '#161b22'],
  line: ['#d0d7de', '#30363d'],
};

const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

for (const [index, theme] of ['light', 'dark'].entries()) {
  void test(`the ${theme} theme uses the tokens of SPEC section 2`, OPTIONS, async (t) => {
    const { page } = await open(t, { theme });
    const shown = await page.evaluate(
      (names) =>
        Object.fromEntries(
          names.map((name) => {
            const probe = document.createElement('span');
            document.body.append(probe);
            probe.style.color = `var(--${name}, transparent)`;
            const { color } = getComputedStyle(probe);
            probe.remove();
            return [name, color];
          }),
        ),
      Object.keys(TOKENS),
    );
    const wanted = Object.fromEntries(Object.entries(TOKENS).map(([name, pair]) => [name, rgb(pair[index])]));
    assert.deepEqual(shown, wanted);
  });
}
