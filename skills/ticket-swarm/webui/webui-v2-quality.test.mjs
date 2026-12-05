// The Code quality tab of the Health view (#142), in a browser against a real server. The history is a
// `.claude/swarm/quality.jsonl` in the shape that `recordQuality` writes; the tests read only what the owner sees.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const NOTE = 'Duplication did not run: jscpd failed (kettle broke)';
const SKILL = 'improve-codebase-architecture';

/** Worst first by hotspot score. The names, the minutes and the order in the record all give other orders. */
const RANKED = [
  'mango',
  'cherry',
  'walnut',
  'apple',
  'plum',
  'banana',
  'quince',
  'fig',
  'olive',
  'date',
  'lemon',
  'kiwi',
].map((name) => `src/${name}-mod.mjs`);
const [WORST] = RANKED;
const TOP = RANKED.slice(0, 10);

const ISSUES = [
  { check: 'method-complexity', line: 311, value: 29, threshold: 17 },
  { check: 'nested-control-flow', line: 523, value: 7, threshold: 4 },
];

function fileEntry(file, rank) {
  const worst = rank === 0;
  return {
    file,
    grade: worst ? 'F' : 'C',
    ratio: worst ? 0.8 : 0.15,
    // The remediation time rises while the hotspot score falls.
    minutes: worst ? 47 : 50 + rank,
    lines: 200,
    issues: worst ? ISSUES : [{ check: 'return-statements', line: 12, value: 6, threshold: 4 }],
    churn: 30 - rank,
    hotspot: 5000 - rank * 100,
    coverage: worst ? 0.43 : 0.91,
    coverageGrade: worst ? 'F' : 'A',
  };
}

const FILES = RANKED.map((file, rank) => fileEntry(file, rank)).toSorted((a, b) => a.file.localeCompare(b.file));

const point = (n, extra) => ({
  sha: `${n}`.repeat(40),
  at: `2026-0${n}-15T10:00:00.000Z`,
  grade: 'A',
  ratio: 0.03,
  coverageGrade: 'C',
  files: FILES,
  note: '',
  ...extra,
});

/** Four HEADs of main; the last one is the current state. */
const HISTORY = [
  point(1, { grade: 'C', ratio: 0.15 }),
  point(2),
  point(3),
  point(4, { grade: 'D', ratio: 0.31, coverageGrade: 'B', note: NOTE }),
];

const HEALTH = {
  checks: [
    { id: 'token-scope', group: 'tracker', title: 'Check token-scope', status: 'fail', blocking: true, detail: 'no' },
    { id: 'all-good', group: 'tracker', title: 'Check all-good', status: 'pass', blocking: false, detail: 'yes' },
  ],
  score: 38,
  blocking: 1,
};

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function repo(t, history) {
  const root = tempDir(t, 'webui-quality-');
  cpSync(FIXTURE, root, { recursive: true });
  const data = path.join(root, 'webui-data.json');
  const recorded = JSON.parse(readFileSync(data, 'utf8'));
  recorded.health = HEALTH;
  writeFileSync(data, JSON.stringify(recorded));
  if (history) {
    const file = path.join(root, '.claude', 'swarm', 'quality.jsonl');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, history.map((record) => `${JSON.stringify(record)}\n`).join(''));
  }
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

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

/** The ready v2 page at `#health`, on its own server. `posts` holds the path of each POST of the page. */
async function open(t, { history = HISTORY } = {}) {
  const home = tempDir(t, 'webui-quality-home-');
  const server = await startServer({ root: repo(t, history), port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') {
      posts.push(new URL(request.url()).pathname);
    }
  });
  const base = server.url.replace(/\/$/u, '');
  await page.goto(`${base}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.locator('#view [data-check="all-good"]').waitFor();
  return { page, posts, base };
}

const tab = (page, name) => {
  const view = page.locator('#view');
  return view.getByRole('tab', { name }).or(view.getByRole('link', { name })).or(view.getByRole('button', { name }));
};
const readinessTab = (page) => tab(page, /^\s*readiness\b/iu);
const qualityTab = (page) => tab(page, /^\s*code quality\b/iu);

const fixButtons = (page) => {
  const view = page.locator('#view');
  const name = /plan a fix/iu;
  return view.getByRole('button', { name }).or(view.getByRole('link', { name }));
};

/** The Code quality tab, with its file rows drawn. */
async function quality(t) {
  const opened = await open(t);
  await qualityTab(opened.page).click();
  await fixButtons(opened.page).first().waitFor();
  return opened;
}

void test('the Health view has the tabs Readiness and Code quality, each in the URL hash', OPTIONS, async (t) => {
  const { page } = await open(t);
  assert.equal(await readinessTab(page).count(), 1, 'one Readiness tab');
  assert.equal(await qualityTab(page).count(), 1, 'one Code quality tab');
  assert.equal(await fixButtons(page).count(), 0, 'Readiness shows no file row');

  await qualityTab(page).click();
  await fixButtons(page).first().waitFor();
  const hash = await page.evaluate(() => location.hash);
  assert.match(hash, /^#\/?health.*quality/iu);
  assert.equal(await page.locator('#view [data-check="all-good"]:visible').count(), 0, 'the checks are not shown');

  await page.reload();
  await fixButtons(page).first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hash, 'the tab stays after a reload');

  await readinessTab(page).click();
  await page.locator('#view [data-check="all-good"]').waitFor({ state: 'visible' });
  assert.notEqual(await page.evaluate(() => location.hash), hash);
  assert.equal(await fixButtons(page).count(), 0);
});

void test('Code quality shows the repo grade badge, the coverage grade and the note', OPTIONS, async (t) => {
  const { page } = await quality(t);
  await page.locator('#view').getByText('kettle broke').first().waitFor({ state: 'visible' });
  // A badge is an element whose text is the letter, or one that names it; the trend table does not count.
  const found = await page.evaluate(() => {
    const all = [...document.querySelectorAll('#view *')].filter((el) => !el.closest('table, svg'));
    const badge = (letter, label) =>
      all.some((el) => el.textContent.trim() === letter) ||
      all.some((el) => label.test(el.getAttribute('aria-label') ?? ''));
    return { grade: badge('D', /grade\b.*\bD\b/iu), coverage: badge('B', /coverage\b.*\bB\b/iu) };
  });
  assert.deepEqual(found, { grade: true, coverage: true });
  assert.match(await page.locator('#view').textContent(), /coverage/iu);
});

void test('the trend has a chart and a table view with one point per main HEAD', OPTIONS, async (t) => {
  const { page } = await quality(t);
  const card = page.locator('#view [data-block="trend"]');
  const points = card.locator('[data-point]');
  await points.first().waitFor({ state: 'visible' });
  assert.equal(await points.count(), HISTORY.length, 'one chart point per HEAD');

  // The table view may need its switch.
  const name = /table/iu;
  const toggle = card.getByRole('button', { name }).or(card.getByRole('tab', { name })).or(card.locator('summary'));
  const rowCounts = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#view table')].map(
        (table) => [...table.querySelectorAll('tr')].filter((row) => row.querySelector('td')).length,
      ),
    );
  let counts = await rowCounts();
  if (!counts.includes(HISTORY.length) && (await toggle.count()) > 0) {
    await toggle.first().click();
    await card.locator('table').first().waitFor();
    counts = await rowCounts();
  }
  assert.ok(counts.includes(HISTORY.length), `a table with ${HISTORY.length} rows, got ${JSON.stringify(counts)}`);
});

void test('the 10 worst files by hotspot score show, worst first', OPTIONS, async (t) => {
  const { page } = await quality(t);
  assert.equal(await fixButtons(page).count(), 10);
  const text = await page.locator('#view').textContent();
  const shown = RANKED.filter((file) => text.includes(file)).toSorted((a, b) => text.indexOf(a) - text.indexOf(b));
  assert.deepEqual(shown, TOP);
});

/** The text of the row of the button `index`: its largest ancestor with no other such button. */
const rowText = async (page, index) =>
  fixButtons(page)
    .nth(index)
    .evaluate((button) => {
      const others = (el) =>
        [...el.querySelectorAll('button, a')].some((b) => b !== button && /plan a fix/iu.test(b.textContent));
      let row = button;
      while (row.parentElement && !others(row.parentElement)) {
        row = row.parentElement;
      }
      const parts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (parts.nextNode()) {
        texts.push(parts.currentNode.textContent);
      }
      return texts.join(' ').replaceAll(/\s+/gu, ' ');
    });

void test('a file row shows its grade, remediation time, coverage and issues', OPTIONS, async (t) => {
  const { page } = await quality(t);
  const text = await rowText(page, 0);
  assert.ok(text.includes(WORST), text);
  assert.match(text, /\bF\b/u, 'grade');
  assert.match(text, /\b47\s*m|0\.8\s*h/iu, 'remediation time');
  assert.match(text, /\b43\s*%/u, 'coverage');
  assert.match(text, /method[- ]complexity/iu);
  assert.match(text, /nested[- ]control[- ]flow/iu);
  for (const value of ISSUES.flatMap(({ line, value: found, threshold }) => [line, found, threshold])) {
    assert.match(text, new RegExp(String.raw`(?<!\d)${value}(?!\d)`, 'u'), `the issue number ${value}`);
  }
});

void test('Plan a fix opens the Plan view with the seed, and creates no ticket', OPTIONS, async (t) => {
  const { page, posts } = await quality(t);
  await fixButtons(page).first().click();
  await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
  await page.locator('#view[data-view="plan"] textarea').first().waitFor();
  // The Plan view draws again when it has read its sessions; the seed must stay.
  await page.waitForTimeout(2000);
  const seed = await page.evaluate(() => {
    const view = document.querySelector('#view');
    const values = [...view.querySelectorAll('input, textarea, select')].map((el) => el.value);
    return [view.textContent, ...values].join('\n');
  });
  assert.ok(seed.includes(WORST), `the file path in: ${seed}`);
  assert.ok(!seed.includes(RANKED[1]), 'no other file');
  assert.ok(seed.includes(SKILL), 'the skill');
  assert.match(seed, /method[- ]complexity/iu);
  assert.match(seed, /nested[- ]control[- ]flow/iu);
  for (const value of ['311', '29', '17', '523']) {
    assert.ok(seed.includes(value), `the issue number ${value}`);
  }
  const writes = posts.filter((p) => ['/plan/publish', '/ticket/quick', '/action'].includes(p));
  assert.deepEqual(writes, []);
});

/** What the Readiness tab says, with the accessible name of the score. */
async function readiness(page) {
  return page.evaluate(() => {
    const view = document.querySelector('#view');
    const score = view.querySelector('[aria-label^="Health score"]')?.getAttribute('aria-label');
    return { score, text: view.innerText.replaceAll(/\s+/gu, ' ') };
  });
}

void test('quality data changes neither the readiness score nor the hero sentence', OPTIONS, async (t) => {
  const without = await open(t, { history: null });
  const before = await readiness(without.page);
  const { page } = await quality(t);
  await readinessTab(page).click();
  await page.locator('#view [data-check="all-good"]').waitFor({ state: 'visible' });
  const withData = await readiness(page);
  assert.equal(before.score, 'Health score 38');
  assert.deepEqual(withData, before);
});
