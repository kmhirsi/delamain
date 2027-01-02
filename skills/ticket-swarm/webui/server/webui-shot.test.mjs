import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { renderFile, shoot, showProbed, showWhole } from './webui-shot.mjs';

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

const APP =
  '<!doctype html><html><body style="margin:0;height:100vh;display:grid;grid-template-rows:40px minmax(0,1fr)">' +
  '<header>Bar</header><main style="overflow:auto"><div style="height:2000px">Top</div><p id="last">End</p></main>' +
  '<ul style="position:absolute;top:0;right:0;height:80px;overflow:auto"><li style="height:900px"></li></ul>' +
  '</body></html>';

test('a page that scrolls inside its own frame is shown whole, and a small list stays as it is', async (t) => {
  const browser = await launchBrowser();
  t.after(() => closeBrowser(browser));
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  await page.setContent(APP);
  const bottom = () => page.locator('#last').evaluate((el) => el.getBoundingClientRect().bottom - innerHeight);
  assert.ok((await bottom()) > 1000, 'the end is far below at first');
  await showWhole(page, 800);
  assert.ok((await bottom()) <= 0, 'the end is in the image');
  assert.ok(page.viewportSize().height < 2300, 'the page grew only by what was hidden');
});

const LONG_APP = APP.replace('height:2000px">Top', 'height:18000px"><button>Undo</button>').replace(
  '<p id="last">End</p>',
  '<section role="group" aria-label="Act card" style="height:300px"><button>Undo</button></section><div style="height:3000px"></div>',
);

test('a probed part far down a very long page is in the image, also when one check matches far above it', async (t) => {
  const browser = await launchBrowser();
  t.after(() => closeBrowser(browser));
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  const card = { 'card.a': { role: 'group', name: 'Act card' }, 'undo.a': { role: 'button', name: 'Undo' } };
  const box = () => page.getByRole('group', { name: 'Act card' }).evaluate((el) => el.getBoundingClientRect().toJSON());
  await page.setContent(LONG_APP);
  assert.equal(await showProbed(page, 800, card), true);
  const { top, bottom } = await box();
  assert.ok(top >= 40 && bottom <= page.viewportSize().height, `the card is in sight: ${top} to ${bottom}`);
  assert.ok(page.viewportSize().height <= 1000, 'the image is no taller than it must be');
  await page.setContent(APP);
  assert.equal(await showProbed(page, 800, card), false, 'a part that is not there leaves the page as it is');
});
