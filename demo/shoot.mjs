import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { startServer } from '../skills/ticket-swarm/webui/server/webui-server.mjs';

const VIEWS = { architecture: 'codebase', ux: 'design', ui: 'ui' };
const READING_MS = 900_000;
const SETTLED_MS = 3_000;
const LOOK_MS = 250;

const [root, out, pointed] = process.argv.slice(2);
if (!root || !out) {
  console.error('usage: node demo/shoot.mjs <clone> <out dir> [part to point at]');
  process.exit(1);
}

function reading() {
  if (!document.body.hasAttribute('data-ready')) {
    return 'the page to open';
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ALL, (node) =>
    node.classList?.contains('cb-outline') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  while (walker.nextNode()) {
    const { nodeType, data, parentElement } = walker.currentNode;
    const said = nodeType === Node.TEXT_NODE ? data.trim() : '';
    if (/^(?:Reading\b.*|This map is out of date.*)…$/u.test(said) && parentElement.checkVisibility()) {
      return said;
    }
  }
  return null;
}

async function settle(page) {
  const end = Date.now() + READING_MS;
  let quiet = 0;
  while (quiet * LOOK_MS < SETTLED_MS) {
    const waits = await page.evaluate(reading);
    if (waits && Date.now() > end) {
      throw new Error(`After fifteen minutes the view still waits for: ${waits}`);
    }
    quiet = waits ? 0 : quiet + 1;
    await page.waitForTimeout(LOOK_MS);
  }
}

function keepNames() {
  const proto = CanvasRenderingContext2D.prototype;
  const { fillText } = proto;
  globalThis.names = new Map();
  proto.fillText = function (text, x, y, ...rest) {
    const at = this.getTransform().transformPoint({ x, y });
    const ratio = this.canvas.width / this.canvas.getBoundingClientRect().width;
    globalThis.names.set(String(text), { x: at.x / ratio, y: at.y / ratio });
    return fillText.call(this, text, x, y, ...rest);
  };
}

async function pointAt(page, name) {
  const at = await page.evaluate((one) => globalThis.names.get(one), name);
  const box = await page.locator('.cb-canvas').boundingBox();
  if (!at) {
    throw new Error(`The map draws no part named ${name}.`);
  }
  await page.mouse.move(box.x + at.x + 20, box.y + at.y - 4);
  await page.waitForTimeout(1000);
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
  await context.addInitScript(keepNames);
  for (const [name, view] of Object.entries(VIEWS)) {
    const page = await context.newPage();
    await page.goto(`${url}#${view}`);
    await page.addStyleTag({
      content: '#usage, #usage-text, #refresh, #refresh-time, #setup-note, .pet { display: none !important }',
    });
    await settle(page);
    const findings = page.locator('.dz-walk .dz-x');
    const places = await page.getByText(/\d+ places? ·/u).count();
    if (places > 0 && (await findings.count()) > 0) {
      await findings.first().click();
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: path.join(out, `${name}.png`) });
    if (name === 'architecture' && pointed) {
      await pointAt(page, pointed);
      await page.screenshot({ path: path.join(out, 'architecture-part.png') });
    }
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
