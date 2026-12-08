import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { shoot } from './webui-shot.mjs';

const PAGE = `<!doctype html><body data-ready><canvas></canvas><p>shot</p></body>`;

/** A page server in a child process, so a blocked main thread here does not stop it. */
async function pageServer(t) {
  const code = `require('node:http').createServer((q, r) => r.end(${JSON.stringify(PAGE)}))
    .listen(0, '127.0.0.1', function () { console.log(this.address().port); });`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const [port] = await once(child.stdout, 'data');
  return `http://127.0.0.1:${String(port).trim()}/`;
}

/**
 * Block the main thread in 5 s spans, as the Web UI server's synchronous calls do, until `file` exists or `end`.
 * True when the file came while the thread was blocked.
 */
function blockUntil(file, end) {
  const span = Date.now() + 5_000;
  while (Date.now() < span) {
    if (existsSync(file)) {
      return Promise.resolve(true);
    }
  }
  if (Date.now() >= end) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => setImmediate(() => resolve(blockUntil(file, end))));
}

test('a shot is written while the main thread is blocked', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-shot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'x.png');
  const url = await pageServer(t);
  const shot = shoot(url, out, { width: 400, theme: 'light' });
  const blockedAtWrite = await blockUntil(out, Date.now() + 60_000);
  try {
    await shot;
  } catch (error) {
    if (/playwright-core|software GL|Executable doesn't exist|chrome/iu.test(error.message)) {
      t.skip(`no GPU Chrome here: ${error.message.split('\n')[0]}`);
      return;
    }
    throw error;
  }
  assert.ok(blockedAtWrite, 'the shot was written while the main thread was blocked');
});

test('a failure in the screenshot worker reaches the caller', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-shot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const was = process.env.CHROME_PATH;
  process.env.CHROME_PATH = path.join(dir, 'no-chrome.exe');
  t.after(() => {
    if (was === undefined) {
      delete process.env.CHROME_PATH;
    } else {
      process.env.CHROME_PATH = was;
    }
  });
  await assert.rejects(shoot('http://127.0.0.1:9/', path.join(dir, 'x.png'), { width: 400, theme: 'light' }));
  assert.equal(existsSync(path.join(dir, 'x.png')), false);
});
