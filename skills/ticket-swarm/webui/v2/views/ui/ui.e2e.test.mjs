import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../../../server/webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../../../fixtures/browser.mjs';
import { BASELINE, KEPT } from './ui-exceptions.mjs';
import { ICONS } from '../../shell/dom.mjs';
import { STATES } from '../../shell/marks.mjs';
import { ACTS } from '../../shell/orb-acts.mjs';
import { FORMS } from '../../shell/orb-forms.mjs';
import { removeLater } from '../../../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../../../..', 'fixtures', 'webui');
const SECTIONS = [
  'mark',
  'lockups',
  'colour',
  'type',
  'space',
  'components',
  'orbs',
  'motion',
  'words',
  'assets',
  'exceptions',
];

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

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

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

const MESSY_CSS = Array.from(
  { length: 30 },
  (_, i) =>
    `.c${i} { color: #${(0x10_20_30 + i * 0x05_07_09).toString(16).padStart(6, '0')}; padding: ${3 + i}px; margin: ${i * 3 + 1}px; }`,
).join('\n');
const MESSY = {
  'index.html':
    '<!doctype html><html><head><link rel="stylesheet" href="messy.css"></head><body><main class="c1">Hi</main></body></html>',
  'messy.css': MESSY_CSS,
};

async function open(t, hash, { theme = 'dark', self = true, files = {}, ready = '.ui .ui-assets' } = {}) {
  const root = tempDir(t, 'webui-ui-');
  cpSync(FIXTURE, root, { recursive: true });
  const own = self ? { 'package.json': '{"name":"@kmhirsi/delamain"}' } : {};
  for (const [file, text] of Object.entries({ ...own, ...files })) {
    writeFileSync(path.join(root, file), text);
  }
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-ui-home-') });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(`${server.url}${hash}`);
  await page.waitForSelector(ready);
  return { page, errors, root };
}

for (const told of [true, false]) {
  const how = told ? '' : ', although the browser never says that the slide is over';
  void test(`a section found while the page still slides in is at its place once it has${how}`, OPTIONS, async (t) => {
    const { page } = await open(t, '#ui/words');
    await page.addStyleTag({
      content:
        'main.view-entering > * { animation-delay: 0s !important; animation-timing-function: step-end !important; }',
    });
    if (!told) {
      await page.evaluate(() => {
        for (const name of ['animationend', 'animationcancel']) {
          addEventListener(name, (event) => event.stopImmediatePropagation(), true);
        }
        globalThis.ResizeObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        };
      });
    }
    await page.locator('.ui-rail a[href="#ui/assets"]').click();
    await page.waitForFunction(() => document.querySelector('#view .ui')?.dataset.section === 'assets');
    await page.waitForFunction(() => !document.querySelector('.view-entering, .view-leaving'));
    await page.waitForFunction(
      () => {
        const [view, section] = [document.querySelector('#view'), document.querySelector('#ui-assets')];
        const from = view.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(section).scrollMarginTop);
        return Math.abs(section.getBoundingClientRect().top - from) < 2;
      },
      null,
      { timeout: 10_000 },
    );
  });
}

void test('the view has its eleven sections, each named in the rail, and every colour passes', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  const ids = await page.locator('.ui-section').evaluateAll((all) => all.map((el) => el.id));
  assert.deepEqual(
    ids,
    SECTIONS.map((id) => `ui-${id}`),
  );
  const links = await page.locator('.ui-rail a').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
  assert.deepEqual(
    links,
    SECTIONS.map((id) => `#ui/${id}`),
  );
  assert.equal(await page.locator('.ui-head .chip').textContent(), '16 colours pass in light and dark');
  assert.equal(await page.locator('.ui-check[data-ok="false"]').count(), 0);
  assert.equal(await page.locator('.ui-check').count(), 32);
  assert.equal(await page.locator('nav.activity a[href="#ui"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('.ui-samples button').count(), 101);
  assert.equal(await page.locator('.ui-samples dd[inert] button').count(), 101);
  assert.deepEqual(errors, []);
});

void test(
  'every form of the orb is shown in each tier, every act, and every gate mode at each size',
  OPTIONS,
  async (t) => {
    const { page, errors } = await open(t, '#ui/orbs');
    const orbs = page.locator('#ui-orbs');
    const forms = await orbs.locator('tr[data-form]').evaluateAll((all) => all.map((el) => el.dataset.form));
    const ends = ['tick', 'cross'];
    assert.deepEqual(new Set([...forms, ...ends]), new Set(Object.keys(FORMS)));
    assert.equal(new Set(forms).size, forms.length, 'no form is listed twice');
    const cells = await orbs
      .locator('tr[data-form]')
      .evaluateAll((all) =>
        all.map((row) => [...row.querySelectorAll('canvas')].map((el) => [el.dataset.form, el.classList[1]])),
      );
    for (const [i, form] of forms.entries()) {
      assert.deepEqual(cells[i], [
        [form, 'c-tier-1'],
        [form, 'c-tier-2'],
        [form, 'c-tier-3'],
      ]);
    }
    const acts = await orbs.locator('tr[data-act]').evaluateAll((all) => all.map((el) => el.dataset.act));
    assert.deepEqual(new Set(acts), new Set(Object.keys(ACTS)));
    assert.equal(new Set(acts).size, acts.length, 'no act is listed twice');
    const played = await orbs
      .locator('tr[data-act]')
      .evaluateAll((all) => all.map((row) => [...row.querySelectorAll('canvas')].map((el) => el.dataset.act)));
    for (const [i, act] of acts.entries()) {
      assert.deepEqual(played[i], [act, act, act, act]);
    }
    const drawn = await orbs.locator('tr[data-act="done"] canvas').first().getAttribute('data-form');
    assert.equal(drawn, 'tick', 'an act that ends takes the form of its mark');
    const motions = await orbs.locator('canvas[data-motion]').evaluateAll((all) => all.map((el) => el.dataset.motion));
    assert.deepEqual(new Set(motions), new Set(['live', 'still']));
    assert.ok(await orbs.locator('canvas.c-blue').count(), 'an orb with no model is shown');
    assert.ok(await orbs.locator('canvas.c-text').count(), 'the plain mark of a role is shown');
    assert.equal(await orbs.locator('.ui-orb-size').count(), 8);
    const modes = await orbs.locator('tr[data-mode]').evaluateAll((all) => all.map((el) => el.dataset.mode));
    assert.deepEqual(new Set(modes), new Set(['count', 'estimate', 'unknown', 'waiting', 'pass', 'fail']));
    const gates = await orbs
      .locator('tr[data-mode]')
      .evaluateAll((all) => all.map((row) => [...row.querySelectorAll('.gate')].map((el) => el.dataset.size)));
    for (const [i, mode] of modes.entries()) {
      assert.deepEqual(gates[i], ['mini', 'node', 'cell', 'big'], `the ${mode} gate at each size`);
    }
    assert.deepEqual(errors, []);
  },
);

void test(
  'Components shows every icon and state, the strand of a team, and the four popovers of the shell',
  OPTIONS,
  async (t) => {
    const { page, errors } = await open(t, '#ui/components');
    const part = (name) =>
      page.locator('.ui-samples > div', { has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) });
    const list = (name, selector, read) => part(name).locator(selector).evaluateAll(read);
    assert.deepEqual(
      await list('Icons', '.ui-icon', (all) => all.map((el) => el.dataset.icon)),
      Object.keys(ICONS),
      'every icon of the app, each by its name',
    );
    assert.deepEqual(
      await list('Icons', '.ui-icon figcaption', (all) => all.map((el) => el.textContent)),
      Object.keys(ICONS),
    );
    assert.equal(await part('Icons').locator('.ui-icon svg').count(), Object.keys(ICONS).length);
    assert.deepEqual(
      await list('State marks', '.state-mark', (all) => all.map((el) => el.getAttribute('aria-label'))),
      Object.values(STATES).map(({ text }) => text),
      'every state, held included',
    );
    const seats = await list('Team strand', '.st-seat', (all) => all.map((el) => el.dataset.seat));
    assert.ok(new Set(seats).size >= 5, `the seats of a team: ${seats.join(', ')}`);
    assert.ok((await part('Team strand').locator('.st-open').count()) > 0, 'an opening where a step can be added');
    const rest = ['Inbox tray', 'Repo menu', 'Usage panel', 'Provider menu'];
    const tone = (name) => list(name, '.progress', (all) => all.map((el) => el.dataset.tone));
    const trays = part('Inbox tray').locator('.ui-tray');
    assert.equal(await trays.count(), 2);
    assert.deepEqual(await trays.first().locator('h3').allTextContents(), ['Needs you', 'For information']);
    assert.ok((await trays.first().locator('.tray-item').count()) >= 4);
    assert.ok(await trays.first().getByText('auto-deny in', { exact: false }).count());
    assert.equal(await trays.last().locator('h3').count(), 0);
    assert.equal(
      await trays
        .last()
        .locator('p', { hasText: /^Nothing needs you$/u })
        .count(),
      1,
    );
    const repos = part('Repo menu').locator('.ui-repo-pop');
    await repos.last().locator('.banner.repo-status').waitFor();
    assert.deepEqual(await repos.first().locator('.repo-row-state').allTextContents(), [
      'Open here',
      'Running',
      'Not running',
    ]);
    assert.equal(await repos.first().locator('.repo-row[aria-current="true"]').count(), 1);
    assert.equal(
      await repos.first().locator('.repo-stop').count(),
      1,
      'only a repo of another Web UI that runs has Stop',
    );
    assert.match(await repos.last().locator('.banner.repo-status').textContent(), /no git repo in that folder/u);
    assert.deepEqual(new Set(await tone('Usage panel')), new Set(['blue', 'amber', 'green', 'red']));
    assert.ok((await part('Usage panel').locator('.usage-stop-line').count()) >= 2);
    assert.equal(
      await part('Usage panel').locator('.usage-stop').count(),
      2,
      'the mark of the stop on a window that pauses',
    );
    assert.equal(
      await part('Usage panel').locator('.empty', { hasText: 'No plan usage reading for Antigravity yet.' }).count(),
      1,
    );
    const menus = part('Provider menu').locator('.ui-provider-pop');
    assert.equal(await menus.count(), 2);
    assert.equal(await menus.first().locator('button[aria-pressed="true"]').textContent(), 'Claude Code');
    assert.equal(await menus.first().locator('button:disabled').textContent(), 'Antigravity');
    assert.match(await menus.first().textContent(), /Antigravity is unavailable: its CLI is not on the PATH/u);
    assert.equal(await menus.first().locator('code', { hasText: 'agy --version' }).count(), 1);
    assert.equal(await menus.first().locator('.banner').count(), 0);
    assert.match(await menus.last().locator('.banner[role="note"]').textContent(), /Turbo/u);
    assert.equal(await menus.last().locator('button[aria-pressed="true"]').textContent(), 'Antigravity');
    assert.deepEqual(
      await Promise.all(rest.map((name) => part(name).count())),
      rest.map(() => 1),
      'each has its own row',
    );
    assert.deepEqual(errors, []);
  },
);

void test('the approved exceptions are marked, and the page counts what the rule test counts', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui/exceptions');
  const kept = page.locator('#ui-exceptions [data-kept]');
  assert.deepEqual(
    await kept.evaluateAll((all) => all.map((el) => el.dataset.kept)),
    KEPT.map(({ selector }) => selector),
  );
  assert.deepEqual(new Set(await kept.locator('.chip').allTextContents()), new Set(['Approved exception']));
  const kinds = page.locator('#ui-exceptions [data-kind]');
  await kinds.first().waitFor();
  const counts = await kinds.evaluateAll((all) =>
    Object.fromEntries(
      all.map((el) => [el.dataset.kind, Number.parseInt(el.querySelector('.ui-exc-count').textContent)]),
    ),
  );
  assert.deepEqual(counts, BASELINE, 'the stylesheets the page loads are the ones the rule test reads');
  const none = Object.keys(BASELINE).filter((kind) => BASELINE[kind] === 0);
  assert.deepEqual(
    await page.locator(`#ui-exceptions [data-kind] .chip`, { hasText: /^None$/u }).count(),
    none.length,
    'a kind with no value written by hand says None, in green',
  );
  assert.equal(await page.locator('#ui-exceptions .banner').isHidden(), true);
  assert.deepEqual(errors, []);
});

void test('a colour row shows the value of each theme, read from the stylesheet', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui/colour');
  const row = page.locator('.ui-colours tr', { has: page.locator('code', { hasText: /^--blue$/u }) });
  assert.deepEqual(await row.locator('.ui-check code').allTextContents(), ['#0969da', '#4493f8']);
  const chips = await row
    .locator('.ui-chip')
    .evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
  assert.deepEqual(chips, ['rgb(9, 105, 218)', 'rgb(68, 147, 248)']);
});

void test(
  'the address of a section marks it in the rail and scrolls to it; a new model keeps the page',
  OPTIONS,
  async (t) => {
    const { page } = await open(t, '#ui/words');
    const current = () => page.locator('.ui-rail a[aria-current]').evaluateAll((all) => all.map((el) => el.hash));
    assert.deepEqual(await current(), ['#ui/words']);
    await page.waitForFunction(() => document.querySelector('#view').scrollTop > 200);
    await page.locator('.ui-rail a[href="#ui/assets"]').click();
    await page.waitForFunction(() => document.querySelector('.ui-rail a[aria-current]')?.hash === '#ui/assets');
    await page.waitForFunction(() => {
      const [view, section] = [document.querySelector('#view'), document.querySelector('#ui-assets')];
      const from = view.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(section).scrollMarginTop);
      return !view.matches('.view-entering') && Math.abs(section.getBoundingClientRect().top - from) < 2;
    });
    assert.deepEqual(await current(), ['#ui/assets']);
    const kept = await page.evaluate(async () => {
      const { render } = await import('/v2/views/ui/ui.mjs');
      const view = document.querySelector('#view');
      const before = { node: view.querySelector('.ui'), top: view.scrollTop };
      render(view, {}, { view: 'ui', arg: 'assets' });
      return view.querySelector('.ui') === before.node && view.scrollTop === before.top;
    });
    assert.equal(kept, true);
    await page.goto(page.url().replace(/#.*$/u, '#ui/nope'));
    await page.waitForFunction(() => document.querySelector('.ui-rail a[aria-current]')?.hash === '#ui/mark');
    assert.deepEqual(await current(), ['#ui/mark'], 'an unknown section is the first one');
  },
);

void test('the theme switch sets the theme of the app and keeps it', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui');
  const pressed = () => page.locator('[aria-label="Theme of the app"] button[aria-pressed="true"]').allTextContents();
  const theme = () =>
    page.evaluate(() => [document.documentElement.dataset.theme ?? null, localStorage.getItem('webui.theme')]);
  assert.deepEqual(await pressed(), ['System']);
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  assert.deepEqual(await pressed(), ['Light']);
  assert.deepEqual(await theme(), ['light', 'light']);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'light');
  await page.reload();
  await page.waitForSelector('.ui .ui-assets');
  assert.deepEqual(await pressed(), ['Light'], 'the choice is kept over a reload');
  await page.getByRole('button', { name: 'System', exact: true }).click();
  assert.deepEqual(await theme(), [null, null]);
});

void test('Copy puts the tokens, the mark and a lockup on the clipboard, and says so', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui/assets');
  const copied = async (name) => {
    const button = page.getByRole('button', { name, exact: true });
    await button.click();
    await page.getByRole('button', { name: 'Copied', exact: true }).waitFor();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    await button.waitFor();
    return text;
  };
  const css = await copied('Copy the tokens as CSS');
  assert.match(css, /--blue: light-dark\(#0969da, #4493f8\);/u);
  assert.match(css, /--brand-tier-3: light-dark\(#c2255c, #e64980\);/u);
  const json = JSON.parse(await copied('Copy the tokens as JSON'));
  assert.deepEqual(json.canvas, { light: '#f6f8fa', dark: '#0d1117' });
  const mark = await copied('Copy the mark as SVG');
  assert.match(mark, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="8 8 48 48"/u);
  const lockup = await copied('Copy the dark lockup');
  assert.match(lockup, /fill="#e64980"/u);
  assert.match(lockup, /fill="#e6edf3"[^>]*>DELAMAIN<\/text>/u);
  const file = await page.getByRole('link', { name: 'Download the light lockup' }).getAttribute('download');
  assert.equal(file, 'delamain-lockup-light.svg');
});

const logoFiles = (dir) =>
  readdirSync(new URL(dir, import.meta.url)).filter((name) => /\.(?:svg|png)$/u.test(name) && name !== 'delamain.svg');

void test('Assets shows every logo file of the app, each to download', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui/assets');
  await page.waitForSelector('.ui .ui-logos img');
  const files = [...logoFiles('../codebase/logos/'), ...logoFiles('../../shell/logos/')].toSorted();
  const shown = await page
    .locator('.ui-logos a')
    .evaluateAll((links) => links.map((a) => a.getAttribute('download')).toSorted());
  assert.deepEqual(shown, files, 'each logo file is on the page once, and nothing else');
  await page.waitForFunction(() => [...document.querySelectorAll('.ui-logos img')].every((img) => img.complete));
  const broken = await page
    .locator('.ui-logos img')
    .evaluateAll((imgs) => imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src));
  assert.deepEqual(broken, [], 'every logo loads');
  assert.deepEqual(errors, []);
});

void test(
  'a repo that is not Delamain gets its own design spec, with the failure points and next steps',
  OPTIONS,
  async (t) => {
    const { page, errors, root } = await open(t, '#ui', { self: false, files: MESSY, ready: '.ui-spec-banner' });
    const banner = page.locator('.ui-spec-banner');
    assert.equal(await banner.getAttribute('data-tone'), 'red');
    assert.equal(await banner.getAttribute('role'), 'alert');
    assert.match(await banner.textContent(), /Failing: no working design system/u);
    assert.ok((await page.locator('.ui-spec-next li').count()) > 0);
    assert.equal(await page.locator('.ui-head a[href="#ui"]').count(), 0);
    const rail = await page.locator('.ui-rail a').evaluateAll((links) => links.map((a) => a.dataset.state));
    assert.equal(rail.length, await page.locator('.ui-main > section').count());
    assert.ok(rail.includes('fail'), rail.join(' '));
    assert.match(
      await page
        .locator('.ui-verdict-card')
        .allTextContents()
        .then((texts) => texts.join(' ')),
      /messy\.css:\d+/u,
    );
    assert.ok((await page.locator('.ui-gap').count()) > 0);
    const save = page.locator('.ui-spec-save');
    assert.match(await save.textContent(), /keeps no design spec yet/u);
    await save.getByRole('button', { name: 'Write the spec' }).click();
    await page.waitForSelector('.ui-spec-saved');
    assert.match(await page.locator('.ui-spec-saved').textContent(), /docs\/design\/DESIGN-REPORT\.md, up to date/u);
    assert.match(readFileSync(path.join(root, 'docs/design/DESIGN-REPORT.md'), 'utf8'), /^# /u);
    unlinkSync(path.join(root, 'messy.css'));
    unlinkSync(path.join(root, 'index.html'));
    await page.getByRole('button', { name: 'Read again' }).click();
    await page.waitForSelector('.ui-spec-banner[data-tone="blue"]');
    assert.match(await page.locator('.ui-spec-banner').textContent(), /No user interface found/u);
    assert.equal(await save.getAttribute('data-tone'), 'amber');
    assert.match(await save.textContent(), /out of date/u);
    assert.equal(await save.getByRole('button', { name: 'Update the spec' }).isEnabled(), true);
    assert.deepEqual(errors, []);
  },
);

void test('Delamain links its rules and its own design spec both ways', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  await page.locator('.ui-head a[href="#ui/spec"]').click();
  await page.waitForSelector('.ui-spec-banner');
  await page.locator('.ui-head a[href="#ui"]').click();
  await page.waitForSelector('.ui .ui-assets');
  assert.deepEqual(errors, []);
});

const idOf = (route) => new URL(route.request().url()).searchParams.get('id');

void test('Delamain wears the draft of its stylesheet, then the newer one, then the file again', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  const file = 'skills/ticket-swarm/webui/v2/shell/shell.css';
  const radii = { d1: '2rem', d2: '3rem' };
  const shown = { now: [] };
  const draftOf = (id) => ({
    id,
    thread: 't1',
    view: 'ui',
    title: `Cards at ${radii[id]}`,
    state: 'open',
    files: [{ path: file, fresh: false, edit: { added: 1, removed: 1 } }],
    facts: [{ text: '1 token changes', tone: 'blue' }],
    preview: { tokens: [{ name: 'radius-card', where: ':root', before: '0.75rem', after: radii[id] }] },
  });
  await page.route('**/pet/drafts', (route) =>
    route.fulfill({ json: { drafts: shown.now.map((id) => ({ id, thread: 't1', view: 'ui', title: id, at: 1 })) } }),
  );
  await page.route('**/pet/draft?id=*', (route) => route.fulfill({ json: draftOf(idOf(route)) }));
  await page.route('**/pet/draft/sheet?*', (route) =>
    route.fulfill({ contentType: 'text/css', body: `:root { --radius-card: ${radii[idOf(route)]}; }` }),
  );
  const show = async (ids) => {
    shown.now = ids;
    await page.evaluate(async () => {
      const own = document.querySelector('link[rel="stylesheet"][href*="/v2/shell/shell.css"]');
      const { refreshDrafts } = await import(new URL('drafts.mjs', own.href).href);
      await refreshDrafts();
    });
  };
  const radius = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius-card').trim());
  const until = (value) =>
    page.waitForFunction(
      (want) => getComputedStyle(document.documentElement).getPropertyValue('--radius-card').trim() === want,
      value,
    );
  const before = await radius();
  assert.notEqual(before, '');

  await show(['d1']);
  await until('2rem');
  assert.match(await page.locator('main .ui-draft').textContent(), /This page is drawn with the draft/u);

  await show(['d2']);
  await until('3rem');
  assert.match(
    await page.locator('main .ui-draft').textContent(),
    /Cards at 3rem.*This page is drawn with the draft/su,
  );
  assert.equal(await page.locator('link[data-draft-sheet]').count(), 1);

  await show([]);
  await until(before);
  assert.equal(await page.locator('link[data-draft-sheet]').count(), 0);
  assert.equal(await page.locator('main .ui-draft').isHidden(), true);
  assert.deepEqual(errors, []);
});

const agreed = (name, change, state) => ({
  key: `component:${name}`,
  kind: 'component',
  change,
  name,
  group: 'Components',
  say: '',
  note: 'A note.',
  at: [name],
  bad: null,
  state,
  why: null,
});

void test(
  'in a host the view is the same page with the feature first, keeps its place, and leaves nothing in the view alone',
  OPTIONS,
  async (t) => {
    const { page, errors } = await open(t, '#ui');
    const alone = await page.locator('.ui-section').evaluateAll((all) => all.map((el) => el.id));
    const items = [agreed('Theme picker', 'new', null), agreed('Switch', 'extend', 'missing')];
    await page.evaluate(async (own) => {
      const { setExtras } = await import('/v2/shell/seat.mjs');
      const { render } = await import('/v2/views/ui/ui.mjs');
      const host = Object.assign(document.createElement('div'), { id: 'host', className: 'ct-host' });
      host.style.cssText = 'position:fixed;inset:0;z-index:99;background:Canvas';
      document.body.append(host);
      globalThis.drawn = 0;
      globalThis.seated = () => {
        globalThis.drawn += 1;
        setExtras('ui', {
          key: String(globalThis.drawn),
          impact: null,
          items: own,
          branch: null,
          held: { at: null },
          title: 'UI',
          sections: [
            {
              id: 'colour',
              name: 'Say it',
              el: () => Object.assign(document.createElement('textarea'), { value: 'typed', name: 'say' }),
            },
          ],
        });
        render(host, { webui: { self: true } }, {});
      };
      history.replaceState(null, '', '#plan/none?tab=ui');
      globalThis.seated();
    }, items);
    const host = page.locator('#host');
    const seen = await host.locator('.ui-section').evaluateAll((all) => all.map((el) => el.id));
    assert.deepEqual(seen, ['ui-feature-contract', 'ui-feature-colour', ...alone]);
    const links = await host.locator('.ui-rail a').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
    assert.equal(links[1], '#plan/none?tab=ui&part=feature-colour');
    assert.ok(links.every((href) => href.startsWith('#plan/none?tab=ui&part=')));
    assert.equal(await host.locator('.ui-ghosts li').count(), 1);
    assert.equal(await host.locator('[data-component="Switch"] .ui-agreed').getAttribute('data-tone'), 'red');
    assert.equal(await host.locator('.ui-draft').count(), 0);

    await host.locator('textarea[name="say"]').focus();
    await host.locator('.ui').evaluate(
      (el) =>
        new Promise((noted) => {
          el.addEventListener('scroll', noted, { once: true });
          el.scrollTop = 90;
        }),
    );
    const kept = await page.evaluate(() => {
      const el = document.querySelector('#host');
      const next = document.createElement('div');
      el.replaceWith(next);
      next.replaceWith(el);
      globalThis.seated();
      return [el.querySelector('.ui').scrollTop, document.activeElement.name];
    });
    assert.deepEqual(kept, [90, 'say']);

    await page.evaluate(() => {
      document.querySelector('#host').remove();
      location.hash = '#ui/type';
    });
    await page.waitForSelector('.ui-rail a[href="#ui/type"][aria-current]');
    assert.equal(await page.locator('.ui-feature, .ui-agreed, .ui-ghosts').count(), 0);
    assert.deepEqual(errors, []);
  },
);

const phoneFit = (page) =>
  page.locator('.ui').evaluate((root) => {
    const rail = root.querySelector('.ui-rail');
    const link = rail.querySelector('[aria-current]').getBoundingClientRect();
    const tops = new Set([...rail.querySelectorAll('a')].map((el) => Math.round(el.getBoundingClientRect().top)));
    const main = root.querySelector('.ui-main').getBoundingClientRect();
    return {
      wide: root.scrollWidth > root.clientWidth || root.clientWidth > innerWidth,
      lines: tops.size,
      under: main.top >= rail.getBoundingClientRect().bottom,
      full: main.width === root.clientWidth,
      shown: link.left >= 0 && link.right <= innerWidth,
    };
  });

void test('on a phone the rail is one line over the page, and nothing is cut', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = { wide: false, lines: 1, under: true, full: true, shown: true };
  assert.deepEqual(await phoneFit(page), fits);
  await page.evaluate(() => {
    location.hash = '#ui/words';
  });
  await page.waitForSelector('.ui-rail a[href="#ui/words"][aria-current]');
  await page.waitForFunction(() => document.querySelectorAll('.ui').length === 1);
  assert.deepEqual(await phoneFit(page), fits);

  await page.evaluate(
    async (items) => {
      const { setExtras } = await import('/v2/shell/seat.mjs');
      const { render } = await import('/v2/views/ui/ui.mjs');
      const host = document.querySelector('.ui').parentElement;
      history.replaceState(null, '', '#plan/none?tab=ui');
      setExtras('ui', { key: 'one', impact: null, items, branch: null, held: { at: null }, title: 'UI', sections: [] });
      render(host, { webui: { self: true } }, {});
    },
    [agreed('Theme picker', 'new', null), agreed('Switch', 'extend', 'missing')],
  );
  await page.waitForSelector('.ui[data-seat] .ct-box');
  assert.deepEqual(await phoneFit(page), fits);
  assert.deepEqual(errors, []);
});

const TUNNEL_STATES = ['off', 'on', 'connected'];
const SCENES = TUNNEL_STATES.map((state) => `.ui svg[role="img"][data-state="${state}"]`);
const TAILSCALE = ['tailscale-dark.svg', 'tailscale-light.svg'];

const inTurn = (items, act) =>
  items.reduce(async (chain, item) => {
    const done = await chain;
    return [...done, await act(item)];
  }, Promise.resolve([]));

const mountScene = (page, state) =>
  page.evaluate(async (first) => {
    const { tunnelScene } = await import('/v2/shell/tunnel.mjs');
    const scene = tunnelScene();
    scene.el.id = 'tunnel-under-test';
    scene.el.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:220px;z-index:99';
    scene.set(first, `the scene is ${first}`);
    document.body.append(scene.el);
    globalThis.tunnel = scene;
  }, state);

const setScene = (page, state) => page.evaluate((next) => globalThis.tunnel.set(next, `the scene is ${next}`), state);

const running = (page, selector = '#tunnel-under-test') =>
  page
    .locator(selector)
    .first()
    .evaluate((el) =>
      el
        .getAnimations({ subtree: true })
        .filter((one) => one.playState === 'running')
        .map((one) => ({
          forever: one.effect.getComputedTiming().iterations === Infinity,
          ms: one.effect.getComputedTiming().duration,
          moves: one.effect
            .getKeyframes()
            .some((frame) =>
              Object.keys(frame).some((key) =>
                /transform|translate|offsetDistance|strokeDashoffset|^x$|cx|Position/u.test(key),
              ),
            ),
        })),
    );

async function lasting(page, state) {
  await setScene(page, state);
  await sleep(2500);
  return running(page);
}

void test('the UI view shows the tunnel scene in its three states, each named in words', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  const names = await inTurn(SCENES, async (selector) => {
    const scene = page.locator(selector).first();
    await scene.waitFor({ timeout: 10e3 });
    return scene.evaluate((el) => el.getAttribute('aria-label') ?? el.querySelector(':scope > title')?.textContent);
  });
  assert.ok(
    names.every((name) => /\S+\s+\S+/u.test(name ?? '')),
    `each name is words: ${names.join(' | ')}`,
  );
  assert.equal(new Set(names).size, 3, 'each state has its own name');
  assert.deepEqual(errors, []);
});

void test('off is still, on glows slowly, and connected has light that runs', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountScene(page, 'off');
  assert.deepEqual(await lasting(page, 'off'), [], 'nothing moves while off');

  const on = await lasting(page, 'on');
  assert.ok(on.length > 0, 'on has a glow');
  assert.ok(
    on.every((one) => one.forever && one.ms >= 2000),
    `the glow is slow and lasts: ${JSON.stringify(on)}`,
  );
  assert.ok(!on.some((one) => one.moves), 'no light runs while no phone is connected');

  const connected = await lasting(page, 'connected');
  assert.ok(
    connected.some((one) => one.forever && one.moves),
    `light runs through the tunnel: ${JSON.stringify(connected)}`,
  );
  assert.deepEqual(errors, []);
});

void test('a change of state moves once, and a redraw does not restart the motion', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountScene(page, 'off');
  await sleep(500);
  const moving = await page.evaluate(() => {
    const { el, set } = globalThis.tunnel;
    set('on', 'the scene is on');
    return el.getAnimations({ subtree: true }).filter((one) => one.effect.getComputedTiming().iterations !== Infinity)
      .length;
  });
  assert.ok(moving > 0, 'the change from off to on moves');
  await sleep(2500);
  assert.ok(!(await running(page)).some((one) => !one.forever), 'and it moves once, then ends');

  await setScene(page, 'connected');
  await sleep(2500);
  const kept = await page.evaluate(async () => {
    const { el, set } = globalThis.tunnel;
    const before = el.getAnimations({ subtree: true });
    const times = before.map((one) => one.currentTime);
    set('connected', 'the scene is connected');
    const now = el.getAnimations({ subtree: true });
    return (
      before.length > 0 &&
      now.length === before.length &&
      now.every((one, i) => one === before[i] && one.currentTime >= times[i])
    );
  });
  assert.equal(kept, true);
});

void test('with reduced motion nothing moves in any state, and the three states still differ', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#ui');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mountScene(page, 'off');
  const pictures = await inTurn(TUNNEL_STATES, async (state) => {
    await setScene(page, state);
    await sleep(300);
    assert.deepEqual(await running(page), [], `no animation runs while ${state}`);
    assert.equal(
      await page.locator('#tunnel-under-test').locator('animate, animateTransform, animateMotion, set').count(),
      0,
    );
    return (await page.locator('#tunnel-under-test').screenshot()).toString('base64');
  });
  assert.equal(new Set(pictures).size, 3, 'off, on and connected each look different');
  await inTurn(SCENES, async (selector) => assert.deepEqual(await running(page, selector), []));
  assert.deepEqual(errors, []);
});

void test('the motion stops while the page is hidden, and comes back', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountScene(page, 'connected');
  const hide = (hidden) =>
    page.evaluate((now) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (now ? 'hidden' : 'visible'),
      });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => now });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  assert.ok((await running(page)).length > 0);
  await hide(true);
  await sleep(300);
  assert.deepEqual(await running(page), []);
  await hide(false);
  await sleep(300);
  assert.ok((await running(page)).some((one) => one.forever && one.moves));
});

void test('at 360 px the whole scene fits, and the PC and the phone can be told apart', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui');
  await page.setViewportSize({ width: 360, height: 780 });
  await inTurn(SCENES, async (selector) => {
    const scene = page.locator(selector).first();
    await scene.scrollIntoViewIfNeeded({ timeout: 10e3 });
    const box = await scene.evaluate((el) => {
      const own = el.getBoundingClientRect();
      const shown = [el, ...el.querySelectorAll('svg')].find(
        (one) => one.hasAttribute('viewBox') && getComputedStyle(one).display !== 'none',
      );
      const view = shown?.viewBox.baseVal;
      const drawn = (shown ?? el).getBBox();
      return {
        left: own.left,
        right: own.right,
        width: own.width,
        height: own.height,
        view: view && view.width > 0 ? [view.x, view.y, view.x + view.width, view.y + view.height] : null,
        drawn: [drawn.x, drawn.y, drawn.x + drawn.width, drawn.y + drawn.height],
      };
    });
    assert.ok(box.left >= 0 && box.right <= 360, `the scene is inside the page: ${box.left} to ${box.right}`);
    assert.ok(box.width >= 260 && box.height >= 80, `large enough to read: ${box.width} by ${box.height}`);
    assert.ok(box.view, 'the scene scales by its viewBox');
    assert.ok(box.drawn[0] < box.view[2] && box.drawn[2] > box.view[0], 'the drawing is in view');
  });
});

for (const theme of ['light', 'dark']) {
  void test(`in the ${theme} theme the scene is drawn and every colour of the UI view passes`, OPTIONS, async (t) => {
    const { page, errors } = await open(t, '#ui', { theme });
    await inTurn(SCENES, (selector) => page.locator(selector).first().waitFor({ timeout: 10e3 }));
    assert.equal(await page.locator('.ui-check[data-ok="false"]').count(), 0);
    assert.deepEqual(errors, []);
  });
}

void test('Assets shows the Tailscale logo in its light and dark forms', OPTIONS, async (t) => {
  const { page } = await open(t, '#ui/assets');
  await page.waitForSelector('.ui .ui-logos img');
  const shown = await page.locator('.ui-logos a').evaluateAll((links) => links.map((a) => a.getAttribute('download')));
  assert.deepEqual(shown.filter((name) => name.startsWith('tailscale')).toSorted(), TAILSCALE);
  const source = readFileSync(new URL('../../shell/logos/README.md', import.meta.url), 'utf8');
  assert.match(source, /tailscale/iu);
  assert.match(source, /https:\/\/\S*tailscale/iu);
});
