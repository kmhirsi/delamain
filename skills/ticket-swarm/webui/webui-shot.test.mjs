import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { shoot } from './webui-shot.mjs';

test('a failure of the screenshot worker reaches the caller and writes no image', async (t) => {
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
