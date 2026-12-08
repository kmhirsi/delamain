// The Web UI v2 shell in a browser: the routes, the activity bar, the views, the stream and the themes.
// Apart from webui-v2.test.mjs, which is at the line limit.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const VIEWS = ['map', 'feature', 'inbox', 'plan', 'agents', 'insights', 'health', 'codebase'];
/** The views of the activity bar on a wide screen: the Inbox and the Plan view open from the title bar. */
const BAR = ['map', 'agents', 'insights', 'health'];

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function fixtureCopy(t) {
  const root = tempDir(t, 'webui-v2-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** The fake `exec` and `spawn`: the shell starts no process. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

/** A server on a copy of the fixture that starts no process. Returns its URL with no final slash. */
async function webui(t) {
  const root = fixtureCopy(t);
  const home = tempDir(t, 'webui-v2-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

let chrome = null;

/** One headless Chrome for the file. These tests read the DOM only, they take no picture. */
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

// The reason to skip the browser tests, or false. The browser that starts here serves the whole file.
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

/** The v2 page at `hash`, once it says it is ready (the same mark `--shot` waits for). */
async function open(t, { hash = '', theme = 'light' } = {}) {
  const url = await webui(t);
  chrome ??= launch();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: theme });
  t.after(() => context.close());
  const page = await context.newPage();
  // The suite runs many Chrome files at once: 10 s is too short for a view under that load.
  page.setDefaultTimeout(30e3);
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Chrome asks for a favicon by itself: its 404 is no error of the page.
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

/** How often the visible text of the page has the word `word`. */
const says = async (page, word) => {
  const text = await page.locator('body').innerText();
  return text.match(new RegExp(String.raw`\b${word}\b`, 'giu'))?.length ?? 0;
};

/** The name of the view the shell draws, from its route (not from the text). */
const shownView = (page) => page.evaluate(() => document.querySelector('#view')?.dataset.view ?? null);

/** Goes to `#hash` and waits two frames, so the view is drawn. */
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
  for await (const view of BAR) {
    const name = new RegExp(String.raw`^\s*${view}\b`, 'iu');
    await bar.getByRole('link', { name }).click();
    await page.waitForFunction((want) => location.hash.startsWith(`#${want}`), view);
  }
  for await (const view of ['inbox', 'plan']) {
    const name = new RegExp(String.raw`^\s*${view}\b`, 'iu');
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

void test('New feature is the one way to the Plan view, and no button of the title bar is off', OPTIONS, async (t) => {
  const { page } = await open(t);
  const bar = page.getByRole('banner');
  assert.equal(await bar.locator('button:disabled').count(), 0);
  await bar.getByRole('link', { name: 'New feature' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#plan'));
});

void test('each hash route shows its view, and an unknown hash shows the map', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  for await (const view of VIEWS) {
    await go(page, view);
    await page.waitForFunction((want) => document.querySelector('#view')?.dataset.view === want, view);
    assert.equal(await shownView(page), view, `#${view} shows the ${view} view`);
  }
  await go(page, 'nope');
  await page.waitForFunction(() => document.querySelector('#view')?.dataset.view === 'map');
  assert.equal(await shownView(page), 'map', 'an unknown hash shows the map');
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
      const { render } = await import(`/v2/views/${name}.mjs`);
      const stream = new EventSource('/events');
      const model = await new Promise((resolve) => {
        stream.addEventListener('message', (event) => resolve(JSON.parse(event.data)));
      });
      stream.close();
      const el = document.createElement('div');
      document.body.append(el);
      // `nav` can be called, and so can each of its members.
      const nav = new Proxy(Function.prototype, { get: () => Function.prototype });
      await render(el, model, nav);
      const shown = el.textContent;
      el.remove();
      return shown;
    }, view);
    assert.match(text, new RegExp(view, 'iu'), `views/${view}.mjs`);
  }
});

// SPEC section 2: [light, dark].
const TOKENS = {
  grey: ['#6e7781', '#7d8590'],
  text: ['#1f2328', '#e6edf3'],
  blue: ['#0969da', '#4493f8'],
  purple: ['#8250df', '#a371f7'],
  green: ['#1a7f37', '#3fb950'],
  amber: ['#9a6700', '#d29922'],
  red: ['#cf222e', '#f85149'],
  haiku: ['#4f8200', '#7fae28'],
  sonnet: ['#0596b0', '#2aa9bd'],
  opus: ['#b5267a', '#d24d96'],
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
