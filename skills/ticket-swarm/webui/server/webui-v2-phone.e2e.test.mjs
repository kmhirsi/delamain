import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { eventWords } from '../v2/shell/status.mjs';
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
