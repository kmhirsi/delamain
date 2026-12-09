// `webui.mjs --shot`: a headless Chrome screenshot of the Web UI page, drawn on the real GPU.
// The browser is driven from a worker thread: the Web UI server shares the main thread and can block it for seconds
// (synchronous `git` and `gh` calls), which would stall every Playwright message and time out the screenshot.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { offThread } from './off-thread.mjs';
import { probePage } from './webui-probe.mjs';

const GPU = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];

/** The GPU that a new WebGL2 context draws on. Evaluated in the browser page. */
function rendererName() {
  const g = document.createElement('canvas').getContext('webgl2');
  const e = g?.getExtension('WEBGL_debug_renderer_info') ?? null;
  return g === null || e === null ? 'unknown' : String(g.getParameter(e.UNMASKED_RENDERER_WEBGL));
}

/** True when a headless Chrome with the screenshot's GPU flags draws on a real GPU. CI runners have none. */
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

/** Open the page at `url` and save the whole of it to `out`, from a worker thread. Throws on software GL. */
export function shoot(url, out, { width, theme, probe }) {
  return offThread(import.meta.url, 'shootHere', url, out, { width, theme, probe });
}

/** `shoot` in this thread. With `probe` (a JSON file of selectors), `probe.json` goes beside `out`. */
export async function shootHere(url, out, { width, theme, probe }) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    throw new Error('`--shot` requires `playwright-core` to be installed (npm install -D playwright-core).');
  }
  const chromePath = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : { channel: 'chrome' }),
    args: GPU,
  });
  try {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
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
    await page.screenshot({ path: out, fullPage: true });
    if (probe) {
      const selectors = JSON.parse(readFileSync(probe, 'utf8'));
      const result = await probePage(page, selectors);
      writeFileSync(path.join(path.dirname(path.resolve(out)), 'probe.json'), `${JSON.stringify(result, null, 2)}\n`);
    }
    for (const error of errors) {
      console.log('page error:', error);
    }
    console.log(`wrote ${path.resolve(out)}`);
  } finally {
    await browser.close();
  }
}

/** Render the HTML file `htmlPath` to the PNG `out` at `width` and `theme`, from a worker thread. No wait for the app. */
export function renderFile(htmlPath, out, { width, theme }) {
  return offThread(import.meta.url, 'renderFileHere', htmlPath, out, { width, theme });
}

/** `renderFile` in this thread: no GL check and no wait for `body[data-ready]`. */
export async function renderFileHere(htmlPath, out, { width, theme }) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    throw new Error('A mockup render requires `playwright-core` to be installed (npm install -D playwright-core).');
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
    await page.screenshot({ path: out, fullPage: true });
  } finally {
    await browser.close();
  }
}
