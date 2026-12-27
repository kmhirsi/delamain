import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { startServer } from '../skills/ticket-swarm/webui/server/webui-server.mjs';

const VIEWS = { architecture: 'codebase', ux: 'design', ui: 'ui' };
const READING_MS = 900_000;
const SETTLED_MS = 3_000;

const [root, out] = process.argv.slice(2);
if (!root || !out) {
  console.error('usage: node demo/shoot.mjs <clone> <out dir>');
  process.exit(1);
}

const reading = () =>
  !document.body.hasAttribute('data-ready') ||
  /Reading (?:the|every|your)|Reading…/u.test(document.querySelector('main')?.innerText ?? document.body.innerText);

async function settle(page) {
  const end = Date.now() + READING_MS;
  let quietSince = Date.now();
  while (Date.now() - quietSince < SETTLED_MS) {
    if (Date.now() > end) {
      throw new Error('The view was still reading after fifteen minutes.');
    }
    if (await page.evaluate(reading)) {
      quietSince = Date.now();
    }
    await page.waitForTimeout(250);
  }
}

const { url, close } = await startServer({
  root: path.resolve(root),
  home: mkdtempSync(path.join(tmpdir(), 'delamain-demo-')),
  port: 0,
});
const chromePath = process.env.CHROME_PATH;
const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: 'chrome' });
mkdirSync(out, { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
  for (const [name, view] of Object.entries(VIEWS)) {
    const page = await context.newPage();
    await page.goto(`${url}#${view}`);
    await page.addStyleTag({ content: '#usage, #usage-text, .pet { display: none !important }' });
    await settle(page);
    const findings = page.locator('.dz-walk .dz-x');
    const places = await page.getByText(/\d+ places? ·/u).count();
    if (places > 0 && (await findings.count()) > 0) {
      await findings.first().click();
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: path.join(out, `${name}.png`) });
    if (name === 'ui') {
      await page.evaluate(() => {
        const heads = [...document.querySelectorAll('main h2, main h3, main h4, main h5')];
        heads.find((el) => el.textContent.trim() === 'Tokens')?.scrollIntoView({ block: 'start' });
        document.querySelector('main').scrollBy(0, -60);
        window.scrollBy(0, -60);
      });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(out, 'ui-colour.png') });
    }
    console.log(`shot ${name}`);
    await page.close();
  }
} finally {
  await browser.close();
  await close();
}
process.exit(0);
