// The list of checks under the cards of the Mockups step (SPEC 5.12).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const CHECKS = [
  { id: 'bell', kind: 'present', text: 'A bell button', a: { role: 'button', name: 'Inbox*' } },
  { id: 'row', kind: 'layout', relation: 'same-row', text: 'Answers on one row', a: { role: 'button' } },
  { id: 'look', kind: 'look', text: 'Same tones as the mockup' },
];

let chrome = null;
const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = (async () => {
      const { chromium } = await import('playwright-core');
      const executablePath = process.env.CHROME_PATH;
      return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
    })()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };
after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

async function open(t) {
  const server = await startServer({ root: FIXTURE, port: 0, home: FIXTURE });
  t.after(() => server.close());
  await server.loaded?.();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(server.url);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return (fn, arg) =>
    page.evaluate(
      async ([src, a]) => {
        const m = await import('/v2/plan-checks.mjs');
        return new Function('m', 'a', `return (${src})(m, a)`)(m, a);
      },
      [fn.toString(), arg],
    );
}

void test('the list shows each check with its kind and text', OPTIONS, async (t) => {
  const run = await open(t);
  const text = await run((m, a) => {
    const el = m.checksList({ id: 'inbox-tray', title: 'Inbox tray' }, a, {});
    const values = [...el.querySelectorAll('input, select, textarea')].map((f) => f.value);
    return `${el.textContent} ${values.join(' ')}`.replaceAll(/\s+/gu, ' ');
  }, CHECKS);
  for (const c of CHECKS) {
    assert.ok(text.includes(c.text), c.text);
  }
  assert.match(text, /present/u);
  assert.match(text, /same-row/u);
  assert.match(text, /look/u);
});

void test('the list has controls to edit and remove each row', OPTIONS, async (t) => {
  const run = await open(t);
  const out = await run((m, a) => {
    const el = m.checksList({ id: 'inbox-tray', title: 'Inbox tray' }, a, {});
    return {
      buttons: el.querySelectorAll('button').length,
      fields: el.querySelectorAll('input, textarea, select').length,
    };
  }, CHECKS);
  assert.ok(out.buttons >= CHECKS.length);
  assert.ok(out.fields >= CHECKS.length);
});
