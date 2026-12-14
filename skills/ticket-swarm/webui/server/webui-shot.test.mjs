import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renderFile, shoot } from './webui-shot.mjs';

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

/** The width and height of the PNG `file`, from its header. */
function pngSize(file) {
  const bytes = readFileSync(file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

const SHEET =
  '<!doctype html><html><body style="margin:0;height:1400px">' +
  '<div data-sheet style="position:absolute;left:50px;top:40px;width:300px;height:120px;background:#345"></div>' +
  '</body></html>';
const LOOSE =
  '<!doctype html><html><body style="margin:0">' +
  '<div style="margin:30px 0 0 20px;width:200px;height:100px;background:#345"></div>' +
  '<script>void 0</script></body></html>';

test('renderFile with crop keeps only the sheet, with a margin; without crop, the whole page', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-crop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const page = (name, html) => {
    const file = path.join(dir, `${name}.html`);
    writeFileSync(file, html);
    return file;
  };
  const sheet = page('sheet', SHEET);
  await renderFile(sheet, path.join(dir, 'sheet.png'), { width: 960, theme: 'dark', crop: true });
  assert.deepEqual(pngSize(path.join(dir, 'sheet.png')), [300 + 32, 120 + 32], 'the marked sheet and 16 px around it');
  const loose = page('loose', LOOSE);
  await renderFile(loose, path.join(dir, 'loose.png'), { width: 960, theme: 'light', crop: true });
  assert.deepEqual(pngSize(path.join(dir, 'loose.png')), [200 + 32, 100 + 32], 'with no mark, what the body holds');
  await renderFile(sheet, path.join(dir, 'page.png'), { width: 960, theme: 'dark' });
  assert.deepEqual(pngSize(path.join(dir, 'page.png')), [960, 1400], 'an old render: the whole page');
});
