// The headless browser of the browser tests: its close ends in bounded time, so a test file that used it exits.
import { setTimeout as sleep } from 'node:timers/promises';
import { killTree } from '../runner/interface-processes.mjs';

/** How long `browser.close()` may take before the browser is killed. */
const CLOSE_MS = 5000;

/** `work`, or `fallback` when it fails or does not end within `ms`. */
async function within(work, ms, fallback) {
  const timer = new AbortController();
  try {
    return await Promise.race([work, sleep(ms, fallback, { signal: timer.signal })]);
  } catch {
    return fallback;
  } finally {
    timer.abort();
  }
}

const kill = (pid) => (signal) => {
  try {
    process.kill(pid, signal);
  } catch {
    // It ended by itself.
  }
};

/** The browser process, which Playwright does not give: the browser itself tells its id. */
async function processOf(browser) {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  const pid = processInfo.find((p) => p.type === 'browser')?.id;
  return pid ? { pid, kill: kill(pid) } : null;
}

/**
 * A headless browser: the one at CHROME_PATH, or the installed Chrome. Its `process()` gives the `{ pid, kill }` of
 * the browser process. `args` are more flags of the browser.
 */
export async function launchBrowser({ args = [] } = {}) {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch({
    headless: true,
    args,
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
  });
  // A launch that waits or fails here would leave a browser that no hook closes.
  const child = await within(processOf(browser), CLOSE_MS, null);
  return Object.assign(browser, { process: () => child });
}

/**
 * Close `browser`. When `browser.close()` does not end within `ms`, or fails, kill the process tree of the browser.
 * With no browser it does nothing.
 */
export async function closeBrowser(browser, { ms = CLOSE_MS } = {}) {
  if (!browser) {
    return;
  }
  const closed = await within(
    browser.close().then(() => true),
    ms,
    false,
  );
  const child = closed ? null : browser.process?.();
  if (child) {
    killTree(child);
  }
}
