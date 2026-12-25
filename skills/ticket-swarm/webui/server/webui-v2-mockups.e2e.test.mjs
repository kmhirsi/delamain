import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const RAW = JSON.parse(readFileSync(path.join(FIXTURE, 'plan-mockups-session.json'), 'utf8'));
const SCREENS = JSON.parse(RAW.decisions[0].answer);
const SESSION = {
  ...RAW,
  screens: SCREENS,
  mockups: [
    { screen: 'inbox-tray', versions: [{ version: 1 }, { version: 2 }], approved: 1, running: false },
    { screen: 'inbox-phone', versions: [{ version: 1 }], approved: 1, running: false },
  ],
};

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
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };
after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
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
  const run = (fn, arg) =>
    page.evaluate(
      async ([src, a]) => {
        const mockups = await import(
          `${new URL(document.querySelector('script[type="module"]').src).pathname.replace(/v2\/shell\/shell\.mjs$/u, '')}v2/views/plan/plan-mockups.mjs`
        );
        return new Function('m', 'a', `return (${src})(m, a)`)(mockups, a);
      },
      [fn.toString(), arg],
    );
  return { page, run };
}

const withScreens = (n) => ({
  ...SESSION,
  screens: n === 0 ? [] : SCREENS,
});

void test('step 3 Review shows in every plan, with or without screens', OPTIONS, async (t) => {
  const { page } = await open(t);
  const bar = async (session) =>
    page.evaluate(async (s) => {
      const { stepBar } = await import(
        `${new URL(document.querySelector('script[type="module"]').src).pathname.replace(/v2\/shell\/shell\.mjs$/u, '')}v2/views/plan/plan-session.mjs`
      );
      return stepBar({ state: {}, redraw() {} }, s).textContent;
    }, session);
  for (const text of await Promise.all([0, 2].map((n) => bar(withScreens(n))))) {
    assert.match(text, /Grill[\s\S]*Spec[\s\S]*Review[\s\S]*Tickets[\s\S]*Start/u);
  }
});

void test('Add a screen posts the form fields', OPTIONS, async (t) => {
  const { run } = await open(t);
  const sent = await run(
    (m) => {
      const posted = [];
      const actions = { addScreen: (...args) => posted.push(args), adding: true };
      const el = m.screenForm(actions);
      document.body.append(el);
      const set = (name, value) => {
        const f = el.querySelector(`[name="${name}"]`);
        f.value = value;
        f.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('title', 'Settings');
      set('view', 'settings');
      set('width', '800');
      el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return JSON.stringify(posted);
    },
    { session: SESSION },
  );
  assert.match(sent, /Settings/u);
  assert.match(sent, /settings/u);
});

void test('the iframe of Open is sandboxed with scripts and no same origin', OPTIONS, async (t) => {
  const { run } = await open(t);
  const out = await run(
    (m, a) => {
      const el = m.frame({ id: 'mock-0001' }, a.screens[0], 2);
      document.body.append(el);
      const frame = document.querySelector('iframe');
      return frame && { sandbox: frame.getAttribute('sandbox'), src: frame.getAttribute('src') };
    },
    { screens: SCREENS },
  );
  assert.ok(out, 'an iframe');
  assert.equal(out.sandbox, 'allow-scripts');
  assert.match(out.src, /\/plan\/mockup\?/u);
});
