// The shared browser helper of the browser tests (#284): its close ends within a bound, also when the browser does not
// answer, and no browser process is left after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from './browser.mjs';

const MS = 500;
// The bound, plus the time a process tree kill takes on a loaded machine.
const LIMIT = MS + 8000;
const never = () => new Promise(() => {});

const NO_BROWSER = await launchBrowser().then(
  async (browser) => {
    await browser.close();
    return false;
  },
  (error) => `no browser can start: ${error.message.split('\n')[0]}`,
);

/** The pids of the direct children of this process that are a browser. */
function browserChildren() {
  const rows =
    process.platform === 'win32'
      ? execFileSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`,
          ],
          { encoding: 'utf8', windowsHide: true },
        ).split('\n')
      : execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat=,comm='], { encoding: 'utf8' })
          .split('\n')
          .map((line) => line.trim().split(/\s+/u))
          // A zombie has ended.
          .filter(([, ppid, stat]) => Number(ppid) === process.pid && !stat.startsWith('Z'))
          .map(([pid, , , ...name]) => `${pid} ${name.join(' ')}`);
  return rows.filter((row) => /chrom|headless/iu.test(row)).map((row) => Number.parseInt(row, 10));
}

async function noBrowserLeft(end = Date.now() + 5000) {
  if (browserChildren().length > 0 && Date.now() < end) {
    await sleep(100);
    return noBrowserLeft(end);
  }
  assert.deepEqual(browserChildren(), []);
}

async function timed(work) {
  const start = Date.now();
  const timer = new AbortController();
  const late = sleep(LIMIT, 'late', { signal: timer.signal });
  try {
    assert.notEqual(await Promise.race([work, late]), 'late', `not ended after ${LIMIT} ms`);
  } finally {
    timer.abort();
    late.catch(() => {});
  }
  return Date.now() - start;
}

test('the close ends within its bound when a stub browser does not answer', { timeout: 30e3 }, async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const stub = { close: never, process: () => child };
  try {
    await timed(closeBrowser(stub, { ms: MS }));
  } finally {
    child.kill('SIGKILL');
  }
});

test(
  'a launched browser opens a page, and its close leaves no process',
  { timeout: 60e3, skip: NO_BROWSER },
  async () => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.setContent('<p>ready</p>');
      assert.equal(await page.textContent('p'), 'ready');
      assert.notDeepEqual(browserChildren(), []);
    } finally {
      await closeBrowser(browser, { ms: 10e3 });
    }
    assert.equal(browser.isConnected(), false);
    await noBrowserLeft();
  },
);

test(
  'a browser that does not answer the close is killed within the bound',
  { timeout: 60e3, skip: NO_BROWSER },
  async () => {
    const browser = await launchBrowser();
    const close = browser.close.bind(browser);
    browser.close = never;
    try {
      await timed(closeBrowser(browser, { ms: MS }));
      await noBrowserLeft();
    } finally {
      // A failure must not leave this file waiting on the browser.
      if (browserChildren().length > 0) {
        await close();
      }
    }
  },
);

test('the browser test files launch through the helper only', () => {
  const dir = path.join(import.meta.dirname, '..');
  const own = path.relative(dir, import.meta.filename).replaceAll('\\', '/');
  const files = readdirSync(dir, { recursive: true })
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.test.mjs') && f !== own && !f.split('/').includes('node_modules'));
  const sources = files.map((f) => [f, readFileSync(path.join(dir, f), 'utf8')]);

  const launching = sources.filter(([, src]) => /chromium\s*\.\s*launch/u.test(src)).map(([f]) => f);
  assert.deepEqual(launching, [], 'these files keep their own launch');

  const using = sources.filter(([, src]) =>
    /from '(?:\.\.?\/)+(?:fixtures\/)?(?:file-)?browser\.mjs'|import\('(?:\.\.?\/)+(?:fixtures\/)?browser\.mjs'\)/u.test(src),
  );
  assert.ok(using.length >= 17, `only ${using.length} test files use the helper`);
});
