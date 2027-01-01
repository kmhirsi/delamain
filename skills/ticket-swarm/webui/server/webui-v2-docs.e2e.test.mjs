import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runChecks } from '../../health/index.mjs';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const ROWS = ['claude-md', 'map-doc', 'glossary', 'adr', 'coding-standards-doc'];

const HOSTILE = [
  '<script>window.pwned = 1;</script>',
  '<img src="/nope.png" onerror="window.pwned = 2">',
  '<div onclick="window.pwned = 3" onmouseover="window.pwned = 4">hostile block</div>',
  'Inline <svg onload="window.pwned = 5"></svg> text.',
  '[a link](javascript:window.pwned=6)',
].join('\n\n');

const doc = (title, marker) => `# ${title}\n\nThe **${marker}** line.\n\n- first ${marker} item\n\n${HOSTILE}\n`;

const filler = Array.from({ length: 60 }, (_, i) => `**filler${i}**:\nPadding definition number ${i}.\n`).join('\n');

const FILES = {
  'CLAUDE.md': doc('Rules heading', 'rulesmarker'),
  'docs/MAP.md': doc('Map heading', 'mapmarker'),
  'GLOSSARY.md': `# Words heading\n\n## Language\n\n**aardvark**:\nThe burrowing definition.\n\n${filler}\n**zebra**:\nThe striped definition.\n\n${HOSTILE}\n`,
  'docs/adr/0001-keep-it.md': `---\nstatus: accepted\ndate: 2026-01-05\n---\n\n# Keep the kettle\n\nThe kettlebody reason.\n\n${HOSTILE}\n`,
  'docs/adr/0002-drop-it.md':
    '---\nstatus: deprecated\ndate: 2026-02-17\n---\n\n# Drop the toaster\n\nThe toasterbody reason.\n',
  'docs/agents/coding-standards.md': doc('Standards heading', 'standardsmarker'),
  'docs/studies/README.md': `# Studies\n\nThe paper: [the paper](../DISCOVERY-PAPER.md). A study: [Kettle](kettle.md).\n\n${HOSTILE}\n`,
  'docs/studies/kettle.md': '# Study: the kettle\n\nThe kettlestudy result.\n',
  'docs/DISCOVERY-PAPER.md': '# The paper\n\nThe paperbody result.\n',
};

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function repo(t) {
  const root = tempDir(t, 'webui-docs-');
  cpSync(FIXTURE, root, { recursive: true });
  for (const [name, text] of Object.entries(FILES)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const data = path.join(root, 'webui-data.json');
  const recorded = JSON.parse(readFileSync(data, 'utf8'));
  recorded.health = runChecks({ root, only: ['context', 'views', 'coding-standards-doc'], provider: 'claude' });
  writeFileSync(data, JSON.stringify(recorded));
  return root;
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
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

async function open(t, hash = '#health') {
  const home = tempDir(t, 'webui-docs-home-');
  const server = await startServer({ root: repo(t), port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  await page.goto(`${server.url.replace(/\/$/u, '')}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return page;
}

const viewButton = (page, id) => {
  const row = page.locator(`[data-check="${id}"]`);
  const name = /^\s*view\b/iu;
  return row.getByRole('button', { name }).or(row.getByRole('link', { name }));
};

async function view(t, id) {
  const page = await open(t);
  await viewButton(page, id).click();
  return page;
}

const shows = (page, text) => page.getByText(text).first().waitFor({ state: 'visible' });

async function assertHarmless(page) {
  await page.waitForTimeout(500);
  const found = await page.evaluate(() => {
    const all = [...document.querySelectorAll('*')];
    return {
      ran: window.pwned ?? null,
      scripts: all.filter((el) => el.localName === 'script' && el.textContent.includes('pwned')).length,
      handlers: all.flatMap((el) => el.getAttributeNames().filter((name) => name.startsWith('on'))),
      links: all.filter((el) => /^\s*javascript:/iu.test(el.getAttribute('href') ?? '')).length,
    };
  });
  assert.deepEqual(found, { ran: null, scripts: 0, handlers: [], links: 0 });
}

void test(
  'each Agent context row and the standards doc row have View, and no context row has Open',
  OPTIONS,
  async (t) => {
    const page = await open(t);
    await page.locator('[data-check="claude-md"]').waitFor();
    for await (const id of ROWS) {
      assert.equal(await viewButton(page, id).count(), 1, `View on ${id}`);
    }
    const old = page.locator('[data-group="context"]').getByRole('button', { name: /^\s*open\s*$/iu });
    assert.equal(await old.count(), 0);
  },
);

for (const [id, kind, heading, marker] of [
  ['claude-md', 'CLAUDE.md', 'Rules heading', 'rulesmarker'],
  ['map-doc', 'MAP.md', 'Map heading', 'mapmarker'],
  ['coding-standards-doc', 'the coding standards doc', 'Standards heading', 'standardsmarker'],
]) {
  void test(`View renders ${kind} as Markdown, with no script and no handler`, OPTIONS, async (t) => {
    const page = await view(t, id);
    await page.getByRole('heading', { name: heading }).waitFor();
    await page
      .getByRole('listitem')
      .filter({ hasText: `first ${marker} item` })
      .first()
      .waitFor();
    assert.equal(await page.locator('strong', { hasText: marker }).count(), 1, '**bold** draws as bold');
    await assertHarmless(page);
  });
}

void test('View renders GLOSSARY.md, with no script and no handler', OPTIONS, async (t) => {
  const page = await view(t, 'glossary');
  await shows(page, 'The burrowing definition.');
  await shows(page, 'aardvark');
  await assertHarmless(page);
});

void test('the glossary search filters the terms', OPTIONS, async (t) => {
  const page = await view(t, 'glossary');
  await shows(page, 'The burrowing definition.');
  const search = page.getByRole('searchbox').or(page.getByRole('textbox', { name: /search|filter|term/iu }));
  const burrowing = page.getByText('The burrowing definition.');
  const striped = page.getByText('The striped definition.');
  await search.first().fill('zebra');
  await burrowing.waitFor({ state: 'hidden' });
  assert.equal(await striped.isVisible(), true, 'the matching term stays');
  await search.first().fill('');
  await burrowing.waitFor({ state: 'visible' });
});

void test('a deep link to a glossary term scrolls to the term', OPTIONS, async (t) => {
  const page = await open(t, '#/health/docs/glossary/zebra');
  await shows(page, 'The striped definition.');
  await page.waitForFunction(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.includes('The striped definition.')) {
        const box = walker.currentNode.parentElement.getBoundingClientRect();
        return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
      }
    }
    return false;
  });
});

void test('the ADRs show as a list with status and date, and each one opens', OPTIONS, async (t) => {
  for await (const [title, status, date, body] of [
    ['Keep the kettle', /accepted/iu, /2026-01-05|Jan\w* 5,? 2026|5 Jan\w* 2026/u, 'The kettlebody reason.'],
    ['Drop the toaster', /deprecated/iu, /2026-02-17|Feb\w* 17,? 2026|17 Feb\w* 2026/u, 'The toasterbody reason.'],
  ]) {
    const page = await view(t, 'adr');
    const entry = page
      .locator('li, tr, [role="row"], [role="listitem"]')
      .filter({ hasText: title })
      .filter({ hasText: status })
      .filter({ hasText: date });
    await entry.first().waitFor();
    await entry.first().getByText(title).click();
    await shows(page, body);
    await assertHarmless(page);
  }
});

void test('Studies opens on the index, and its links open each study and the paper', OPTIONS, async (t) => {
  for await (const [name, body] of [
    ['Kettle', 'The kettlestudy result.'],
    ['the paper', 'The paperbody result.'],
  ]) {
    const page = await open(t, '#health/docs/studies');
    await page.getByRole('link', { name, exact: true }).click();
    await shows(page, body);
    await assertHarmless(page);
  }
});
