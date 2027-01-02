import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { offThread, offThreadWithin } from './off-thread.mjs';
import { probePage } from './webui-probe.mjs';

const GPU = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];

const NO_PLAYWRIGHT =
  'Delamain misses its package `playwright-core`: install Delamain again (npm install -g @kmhirsi/delamain).';

function rendererName() {
  const g = document.createElement('canvas').getContext('webgl2');
  const e = g?.getExtension('WEBGL_debug_renderer_info') ?? null;
  return g === null || e === null ? 'unknown' : String(g.getParameter(e.UNMASKED_RENDERER_WEBGL));
}

export async function hasHardwareGl() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
    const chromePath = process.env.CHROME_PATH;
    const browser = await chromium.launch({
      headless: true,
      ...(chromePath ? { executablePath: chromePath } : { channel: 'chrome' }),
      args: GPU,
    });
    try {
      const page = await browser.newPage();
      return !/swiftshader|llvmpipe|software/iu.test(await page.evaluate(rendererName));
    } finally {
      await browser.close();
    }
  } catch {
    return false;
  }
}

const HEIGHT = 900;
const TALLEST = 6000;
const PROBED_MARGIN = 80;
const PICTURE_MS = 30_000;
const CLOSE_MS = 3000;

function hiddenBelow() {
  const all = [...document.querySelectorAll('body, body *')];
  const scrollers = all.filter((el) => {
    const { overflowY } = getComputedStyle(el);
    return ['auto', 'scroll'].includes(overflowY) && el.clientHeight >= innerHeight / 2 && el.clientWidth > 0;
  });
  return Math.max(0, ...scrollers.map((el) => el.scrollHeight - el.clientHeight));
}

export async function showWhole(page, width) {
  let height = HEIGHT;
  let below = await page.evaluate(hiddenBelow);
  for await (const _ of [1, 2, 3]) {
    if (below <= 1 || height >= TALLEST) {
      return;
    }
    height = Math.min(TALLEST, height + Math.ceil(below));
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    below = await page.evaluate(hiddenBelow);
  }
}

function scrollMainBy(by) {
  const scrollers = [...document.querySelectorAll('body, body *')]
    .filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY))
    .filter((el) => el.clientHeight >= innerHeight / 2)
    .map((el) => ({ el, hidden: el.scrollHeight - el.clientHeight }));
  const [main] = scrollers.toSorted((a, b) => b.hidden - a.hidden);
  main?.el.scrollBy({ top: by, behavior: 'instant' });
}

function fullestSpan(probed) {
  const boxes = Object.values(probed)
    .flatMap((entry) => entry.boxes ?? [])
    .filter((box) => box.height > 0)
    .map((box) => ({ top: box.y, bottom: box.y + box.height }));
  const room = TALLEST - 2 * PROBED_MARGIN;
  const groups = boxes.map(({ top }) => boxes.filter((box) => box.top >= top && box.bottom <= top + room));
  const [fullest = []] = groups.toSorted((a, b) => b.length - a.length);
  return {
    top: Math.min(...fullest.map((box) => box.top)),
    bottom: Math.max(0, ...fullest.map((box) => box.bottom)),
  };
}

export async function showProbed(page, width, selectors) {
  const { top, bottom } = fullestSpan(await probePage(page, selectors));
  if (bottom <= TALLEST) {
    return false;
  }
  const height = Math.min(TALLEST, Math.max(HEIGHT, Math.ceil(bottom - top) + 2 * PROBED_MARGIN));
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(200);
  const moved = fullestSpan(await probePage(page, selectors));
  await page.evaluate(scrollMainBy, Math.floor(moved.top) - PROBED_MARGIN);
  await page.waitForTimeout(200);
  return true;
}

export function shoot(url, out, { width, theme, probe }) {
  return offThread(import.meta.url, 'shootHere', url, out, { width, theme, probe });
}

export async function shootHere(url, out, { width, theme, probe }) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    throw new Error(NO_PLAYWRIGHT);
  }
  const chromePath = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : { channel: 'chrome' }),
    args: GPU,
  });
  try {
    const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: theme });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(url);
    const renderer = await page.evaluate(rendererName);
    console.log('GL renderer:', renderer);
    if (/swiftshader|llvmpipe|software/iu.test(renderer)) {
      throw new Error('Chrome fell back to software GL: no screenshot.');
    }
    await page.waitForSelector('body[data-ready]', { timeout: 90_000 });
    await page.waitForTimeout(500);
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const selectors = probe ? JSON.parse(readFileSync(probe, 'utf8')) : null;
    if (selectors) {
      const result = await probePage(page, selectors);
      writeFileSync(path.join(path.dirname(path.resolve(out)), 'probe.json'), `${JSON.stringify(result, null, 2)}\n`);
    }
    if (!selectors || !(await showProbed(page, width, selectors))) {
      await showWhole(page, width);
    }
    await page.screenshot({ path: out, fullPage: true });
    for (const error of errors) {
      console.log('page error:', error);
    }
    console.log(`wrote ${path.resolve(out)}`);
  } finally {
    await browser.close();
  }
}

export function renderFile(htmlPath, out, { width, theme, crop = false }) {
  return offThreadWithin(PICTURE_MS, import.meta.url, 'renderFileHere', htmlPath, out, { width, theme, crop });
}

export async function closeSoon(browser, ms = CLOSE_MS) {
  const late = Promise.withResolvers();
  const timer = setTimeout(late.resolve, ms);
  await Promise.race([browser.close(), late.promise]);
  clearTimeout(timer);
}

const SHEET_MARGIN = 16;

function sheetBox(margin) {
  const marked = document.querySelector('[data-sheet]');
  const shown = marked
    ? [marked]
    : [...document.body.children].filter((el) => !['SCRIPT', 'STYLE'].includes(el.tagName));
  const boxes = shown.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (boxes.length === 0) {
    return null;
  }
  const page = document.documentElement;
  const left = Math.max(0, Math.floor(Math.min(...boxes.map((r) => r.left)) + window.scrollX - margin));
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((r) => r.top)) + window.scrollY - margin));
  const right = Math.min(page.scrollWidth, Math.ceil(Math.max(...boxes.map((r) => r.right)) + window.scrollX + margin));
  const bottom = Math.min(
    page.scrollHeight,
    Math.ceil(Math.max(...boxes.map((r) => r.bottom)) + window.scrollY + margin),
  );
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

export async function renderFileHere(htmlPath, out, { width, theme, crop = false }) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    throw new Error(NO_PLAYWRIGHT);
  }
  const chromePath = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : { channel: 'chrome' }),
  });
  try {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
    const page = await context.newPage();
    await page.goto(pathToFileURL(path.resolve(htmlPath)).href);
    await page.waitForTimeout(300);
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    const clip = crop ? await page.evaluate(sheetBox, SHEET_MARGIN) : null;
    await page.screenshot({ path: out, fullPage: true, ...(clip ? { clip } : {}) });
  } finally {
    await closeSoon(browser);
  }
}
