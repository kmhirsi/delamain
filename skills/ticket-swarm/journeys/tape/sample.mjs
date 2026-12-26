#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { killTree } from '../../runner/interface-processes.mjs';
import { FEATURE, MOCKUPS, SESSION, mockupPng, writeRepo, writeScene } from '../demo.mjs';
import { launcherIn } from '../stand-in-agent/launcher.mjs';
import { pack, reportOf } from './pack.mjs';
import { startRecorder } from './record.mjs';

export const SAMPLE = path.join(import.meta.dirname, 'samples', 'demo.tape');
const QUIET_MS = 12_000;
const WALK = {
  asking: [`plan/${SESSION}`, `plan/${SESSION}?tab=code`, `plan/${SESSION}?tab=story`, `plan/${SESSION}?tab=ui`, 'map'],
  running: [
    'map',
    `feature/${FEATURE}`,
    `feature/${FEATURE}?lens=code`,
    `feature/${FEATURE}?lens=story`,
    `feature/${FEATURE}?lens=ui`,
    `plan/${SESSION}`,
  ],
  ready: [
    'map',
    `feature/${FEATURE}`,
    `feature/${FEATURE}?lens=demo`,
    `feature/${FEATURE}?lens=code`,
    `feature/${FEATURE}?lens=story`,
    `feature/${FEATURE}?lens=ui`,
    `plan/${SESSION}`,
  ],
};

function startApp(root) {
  const child = spawn(
    process.execPath,
    [path.join(import.meta.dirname, '..', '..', 'webui.mjs'), '--root', root, '--no-open', '--port', '0'],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
      env: { ...process.env, CLAUDE_BIN: launcherIn(path.join(tmpdir(), 'delamain-tape-agent')) },
    },
  );
  return new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const url = /Web UI: (\S+)/u.exec(text)?.[1];
      if (url) {
        resolve({ url, child });
      }
    });
    child.on('exit', (code) => reject(new Error(`The Web UI ended with code ${code}.`)));
  });
}

function beatOf(root) {
  const dir = path.join(root, '.claude', 'swarm');
  const timer = setInterval(() => {
    for (const file of existsSync(dir) ? readdirSync(dir) : []) {
      if (file.endsWith('.alive')) {
        const at = path.join(dir, file);
        writeFileSync(at, JSON.stringify({ ...JSON.parse(readFileSync(at, 'utf8')), t: new Date().toISOString() }));
      }
    }
  }, 5000);
  return () => clearInterval(timer);
}

async function drawMockups(browser, root) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  for await (const [file, html] of Object.entries(MOCKUPS)) {
    await page.setContent(html);
    mkdirSync(path.dirname(mockupPng(root, file)), { recursive: true });
    await page.screenshot({ path: mockupPng(root, file), fullPage: true });
  }
  await page.close();
}

function quietOf(page) {
  const open = new Set();
  let last = Date.now();
  const note = (change) => (request) => {
    if (request.resourceType() !== 'eventsource') {
      change(request);
      last = Date.now();
    }
  };
  page.on(
    'request',
    note((request) => open.add(request)),
  );
  page.on(
    'requestfinished',
    note((request) => open.delete(request)),
  );
  page.on(
    'requestfailed',
    note((request) => open.delete(request)),
  );
  const wait = async (until) => {
    await page.waitForTimeout(250);
    if (Date.now() < until && (open.size > 0 || Date.now() - last < 2000)) {
      await wait(until);
    }
  };
  return async () => {
    last = Date.now();
    await wait(last + QUIET_MS);
  };
}

export async function recordDemo(dir) {
  const home = mkdtempSync(path.join(tmpdir(), 'delamain-tape-'));
  const root = writeRepo(home);
  const browser = await launchBrowser();
  let app = null;
  let recorder = null;
  let stopBeat = null;
  try {
    await drawMockups(browser, root);
    writeScene(root, 'empty');
    app = await startApp(root);
    stopBeat = beatOf(root);
    recorder = await startRecorder({ to: app.url, dir });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const quiet = quietOf(page);
    await page.goto(`${recorder.url}v2#home`);
    await page.waitForSelector('body[data-ready]');
    for await (const [name, hashes] of Object.entries(WALK)) {
      writeScene(root, name);
      await page.evaluate(() =>
        fetch('/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      );
      await quiet();
      const { missed } = await recorder.mark(name);
      for await (const hash of hashes) {
        await page.evaluate((to) => {
          location.hash = to;
        }, hash);
        await quiet();
      }
      if (name === 'asking') {
        await page.evaluate((to) => {
          location.hash = to;
        }, hashes[0]);
        await page.getByRole('tab', { name: 'Questions' }).click();
        await page.locator('[data-accept]').first().click();
        await page.waitForTimeout(8000);
        await quiet();
      }
      console.log(`scene ${name}${missed.length > 0 ? `, not read: ${missed.join(', ')}` : ''}`);
    }
  } finally {
    stopBeat?.();
    await closeBrowser(browser);
    await recorder?.close();
    if (app) {
      killTree(app.child);
      await new Promise((resolve) => {
        app.child.once('close', resolve);
      });
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { out: { type: 'string', default: SAMPLE }, raw: { type: 'string' } },
  });
  const dir = values.raw ?? mkdtempSync(path.join(tmpdir(), 'delamain-tape-raw-'));
  await recordDemo(dir);
  console.log(`raw tape: ${dir}`);
  const done = await pack({ from: dir, out: values.out, scenes: Object.keys(WALK) });
  console.log(reportOf(done));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await main(process.argv.slice(2));
}
