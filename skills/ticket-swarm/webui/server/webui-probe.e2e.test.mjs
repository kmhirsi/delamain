// The probe in real headless Chrome, on small HTML pages.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { hasHardwareGl } from './webui-shot.mjs';
import { probePage } from './webui-probe.mjs';

const WEBUI = path.resolve(import.meta.dirname, '../..', 'webui.mjs');
const FIXTURE = path.resolve(import.meta.dirname, '../..', 'fixtures', 'webui');

const HTML = `<!doctype html><html><body style="margin:0">
<header><button style="width:100px;height:30px">Inbox 3</button><button>Settings</button></header>
<main><ul><li><button>Inbox item</button></li></ul>
<section aria-label="Tight"><div role="group" aria-label="Wrap" style="width:60px;height:20px;overflow:visible">
<span style="display:block;white-space:nowrap;width:300px">a very long text that does not wrap</span></div></section>
<div style="width:50px;height:20px;overflow:hidden"><button style="width:200px;height:20px">Clipped</button></div>
<button style="width:80px;height:25px">Fine</button></main></body></html>`;

let hasBrowser = false;
// A screenshot needs a real GPU: the Web UI refuses software GL, and CI runners have none.
let hasGpu = false;

before(async () => {
  try {
    await closeBrowser(await launchBrowser());
    hasBrowser = true;
  } catch {
    hasBrowser = false;
  }
  hasGpu = hasBrowser && (await hasHardwareGl());
});

async function probe(selectors) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
    await page.setContent(HTML);
    return await probePage(page, selectors);
  } finally {
    await closeBrowser(browser);
  }
}

test('role and exact name gives the box of the element', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'button', name: 'Fine' } });
  assert.equal(out.k.boxes.length, 1);
  assert.equal(out.k.boxes[0].width, 80);
  assert.equal(out.k.boxes[0].height, 25);
  assert.deepEqual(out.k.overflow, [false]);
});

test('role and name prefix matches the start of the name', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'button', name: 'Inbox*' } });
  assert.equal(out.k.boxes.length, 2);
});

test('within limits the match to the inside of another element', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'button', name: 'Inbox*', within: { role: 'banner' } } });
  assert.equal(out.k.boxes.length, 1);
  assert.equal(out.k.boxes[0].width, 100);
  assert.equal(out.k.boxes[0].height, 30);
});

test('a selector that matches nothing gives no boxes', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'button', name: 'Nope' } });
  assert.deepEqual(out.k.boxes, []);
});

test('content wider than its box is marked as overflowing', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'group', name: 'Wrap' } });
  assert.deepEqual(out.k.overflow, [true]);
});

test('an element clipped by an overflow hidden ancestor is marked', async () => {
  if (!hasBrowser) return;
  const out = await probe({ k: { role: 'button', name: 'Clipped' } });
  assert.deepEqual(out.k.overflow, [true]);
});

test('--probe with --shot writes the image and probe.json', (t) => {
  if (!hasGpu) return;
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-probe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(dir, 'selectors.json');
  execFileSync(process.execPath, [
    '-e',
    `require('node:fs').writeFileSync(${JSON.stringify(file)}, JSON.stringify({ 'any.a': { role: 'button' } }))`,
  ]);
  const out = path.join(dir, 'shots');
  execFileSync(
    process.execPath,
    [
      WEBUI,
      '--root',
      FIXTURE,
      '--view',
      'inbox',
      '--width',
      '480',
      '--theme',
      'dark',
      '--probe',
      file,
      '--shot',
      `${out}/`,
    ],
    { stdio: 'pipe', timeout: 120_000 },
  );
  assert.ok(existsSync(path.join(out, 'probe.json')));
  const json = JSON.parse(readFileSync(path.join(out, 'probe.json'), 'utf8'));
  assert.ok(Array.isArray(json['any.a'].boxes));
  assert.ok(existsSync(path.join(out, 'inbox-480-dark.png')));
});
