// The browser of a test file: one browser serves the whole file and closes after its tests.
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { closeBrowser, launchBrowser } from '../webui/browser.mjs';

/** Whether playwright-core can be loaded. */
function hasPlaywright() {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts the browser of the test file and closes it after the file's tests: `chrome` is the promise of the browser,
 * or null, and `skip` the reason to skip the browser tests, or false.
 */
export async function fileBrowser() {
  if (!hasPlaywright()) {
    return { chrome: null, skip: 'playwright-core not installed' };
  }
  const chrome = launchBrowser();
  const skip = await chrome.then(
    () => false,
    (error) => `no browser can start: ${error.message.split('\n')[0]}`,
  );
  // Registered once the browser has started: registered before, the hook closed the browser before the browser
  // tests of a file whose first tests are synchronous had run.
  after(async () => {
    const browser = await chrome.catch(() => null);
    await closeBrowser(browser);
  });
  return { chrome, skip };
}
