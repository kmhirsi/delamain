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

void test(
  'step 3 Review shows in every plan: its lenses are Story and Code with no screen, and UI, which holds the mockups, with screens',
  OPTIONS,
  async (t) => {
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
    const tabs = async (session) =>
      page.evaluate(async (s) => {
        const m = await import(
          `${new URL(document.querySelector('script[type="module"]').src).pathname.replace(/v2\/shell\/shell\.mjs$/u, '')}v2/views/plan/plan-mockups.mjs`
        );
        const el = m.mockupsStep(s, {});
        const pressed = el.querySelector('[aria-pressed="true"]')?.dataset.item;
        return { pressed, tabs: [...el.querySelectorAll('[data-item^="tab:"]')].map((b) => b.dataset.item) };
      }, session);
    const lean = await tabs(withScreens(0));
    assert.equal(lean.pressed, 'tab:story');
    assert.deepEqual(lean.tabs, ['tab:tree', 'tab:story', 'tab:code']);
    const full = await tabs(withScreens(2));
    assert.equal(full.pressed, 'tab:ui');
    assert.deepEqual(full.tabs, ['tab:tree', 'tab:story', 'tab:code', 'tab:ui']);
  },
);

const TRAY = { screen: 'inbox-tray', versions: [{ version: 1 }, { version: 2 }], approved: 1, running: false };
const PHONE = { screen: 'inbox-phone', versions: [{ version: 1 }], approved: 1, running: false };

void test('one card per screen with title, version, width and state chip', OPTIONS, async (t) => {
  const { run } = await open(t);
  const cards = await run(
    (m, a) => {
      const noop = Function.prototype;
      const actions = { send: noop, add: noop, open: noop, versions: noop, approve: noop };
      return a.screens.map((s, i) => m.mockupCard(s, a.mockups[i], actions).textContent.replaceAll(/\s+/gu, ' '));
    },
    { screens: SCREENS, mockups: [TRAY, PHONE] },
  );
  assert.equal(cards.length, 2);
  assert.match(cards[0], /Inbox tray/u);
  assert.match(cards[0], /v2 · 1440 px/u);
  assert.match(cards[0], /to approve/u);
  assert.match(cards[0], /Open/u);
  assert.match(cards[0], /Versions/u);
  assert.match(cards[0], /Approve/u);
  assert.match(cards[1], /Inbox on a phone/u);
  assert.match(cards[1], /v1 · 390 px/u);
  assert.match(cards[1], /approved/u);
});

void test('the state chip follows the state of the mockup', OPTIONS, async (t) => {
  const { run } = await open(t);
  const chips = await run(
    (m, a) => {
      const noop = Function.prototype;
      const actions = { send: noop, add: noop, open: noop, versions: noop, approve: noop };
      const mocks = {
        'to draw': { versions: [], running: false },
        drawing: { versions: [], running: true },
        'to approve': { versions: [{ version: 1 }], approved: null },
        'change asked': { versions: [{ version: 1 }], approved: 1, running: true },
        approved: { versions: [{ version: 1 }], approved: 1 },
      };
      return Object.entries(mocks).map(([state, mock]) => {
        const chip = m.mockupCard(a.screen, mock, actions).querySelector('.mockup-state');
        return chip?.textContent === state;
      });
    },
    { screen: SCREENS[0] },
  );
  assert.deepEqual(chips, [true, true, true, true, true]);
});

void test('the UI tab has a count of screens and the change box posts the selected screen', OPTIONS, async (t) => {
  const { page, run } = await open(t);
  const out = await run(
    (m, a) => {
      const sent = [];
      const noop = Function.prototype;
      const actions = {
        send: (...args) => sent.push(args),
        add: noop,
        selected: 'inbox-tray',
        open: noop,
        versions: noop,
        approve: noop,
      };
      const el = m.mockupsStep(a.session, actions);
      document.body.append(el);
      const text = el.textContent + ' ' + el.querySelector('[data-item="mockup-change"]').getAttribute('aria-label');
      const box = el.querySelector('[data-item="mockup-change"]');
      box.value = 'calmer tray';
      box.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return { text, sent: JSON.stringify(sent) };
    },
    { session: SESSION },
  );
  assert.match(out.text, /UI\s*\(2\)/u);
  assert.match(out.text, /Say what to change on the selected mockup/u);
  assert.match(out.sent, /calmer tray/u);
  assert.match(out.sent, /inbox-tray/u);
  void page;
});

void test('Add a screen posts the form fields', OPTIONS, async (t) => {
  const { run } = await open(t);
  const sent = await run(
    (m, a) => {
      const posted = [];
      const actions = { addScreen: (...args) => posted.push(args), adding: true };
      const el = m.mockupsStep(a.session, actions);
      document.body.append(el);
      const set = (name, value) => {
        const f = el.querySelector(`[name="${name}"]`);
        f.value = value;
        f.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('title', 'Settings');
      set('view', 'settings');
      set('width', '800');
      el.querySelector('form.screen-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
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
      const actions = { id: 'mock-0001', opened: { screen: 'inbox-tray', v: 2 } };
      const el = m.mockupsStep(a.session, actions);
      document.body.append(el);
      const frame = document.querySelector('iframe');
      return frame && { sandbox: frame.getAttribute('sandbox'), src: frame.getAttribute('src') };
    },
    { session: SESSION },
  );
  assert.ok(out, 'an iframe');
  assert.equal(out.sandbox, 'allow-scripts');
  assert.match(out.src, /\/plan\/mockup\?/u);
});
