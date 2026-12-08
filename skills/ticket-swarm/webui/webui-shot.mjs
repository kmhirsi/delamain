// `webui.mjs --shot`: a headless Chrome screenshot of the Web UI page, drawn on the real GPU.
// The browser is driven from a worker thread: the Web UI server shares the main thread and can block it for seconds
// (synchronous `git` and `gh` calls), which would stall every Playwright message and time out the screenshot.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

const GPU = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];

/** The GPU that a new WebGL2 context draws on. Evaluated in the browser page. */
function rendererName() {
  const g = document.createElement('canvas').getContext('webgl2');
  const e = g?.getExtension('WEBGL_debug_renderer_info') ?? null;
  return g === null || e === null ? 'unknown' : String(g.getParameter(e.UNMASKED_RENDERER_WEBGL));
}

/**
 * Open the page at `url` and save the whole of it to `out`, from a worker thread whose event loop the caller cannot
 * block. Throws on software GL.
 */
export function shoot(url, out, { width, theme }) {
  return new Promise((resolve, reject) => {
    // A throw in the worker comes as its `error` event, before `exit`.
    const worker = new Worker(new URL(import.meta.url), { workerData: { url, out, width, theme } });
    worker.on('error', reject);
    worker.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`the screenshot worker exited with code ${code}`)),
    );
  });
}

/** `shoot` in this thread. */
async function shootHere(url, out, { width, theme }) {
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
    for (const error of errors) {
      console.log('page error:', error);
    }
    console.log(`wrote ${path.resolve(out)}`);
  } finally {
    await browser.close();
  }
}

if (!isMainThread && workerData?.url) {
  const { url, out, width, theme } = workerData;
  await shootHere(url, out, { width, theme });
}
