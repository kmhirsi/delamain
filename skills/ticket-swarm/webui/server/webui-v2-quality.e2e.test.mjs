import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const SKILL = 'improve-codebase-architecture';
const FILE = 'saves/format.mjs';
const SENTENCE = /saves\/format\.mjs: a function is far too complex \(line 311\)/u;

const ISSUES = [
  { check: 'method-complexity', line: 311, value: 29, threshold: 17 },
  { check: 'nested-control-flow', line: 523, value: 5, threshold: 4 },
];

let repo = null;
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

before(async () => {
  if (SKIP) return;
  repo = makeArchitectureRepo();
  cpSync(FIXTURE, repo.root, { recursive: true });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo.root, encoding: 'utf8' }).trim();
  const checkout = await checkoutOf(repo.root, head);
  const record = {
    sha: checkout.stamp,
    head,
    at: '2026-05-15T10:00:00.000Z',
    grade: 'D',
    ratio: 0.31,
    coverageGrade: 'B',
    note: '',
    files: [{ file: FILE, grade: 'F', lines: 200, issues: ISSUES, churn: 30, hotspot: 5000, coverage: 0.43 }],
  };
  const history = path.join(repo.root, '.claude', 'swarm', 'quality.jsonl');
  mkdirSync(path.dirname(history), { recursive: true });
  writeFileSync(history, `${JSON.stringify(record)}\n`);
});

after(async () => {
  repo?.cleanup();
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

async function open(t, hash) {
  const home = mkdtempSync(path.join(tmpdir(), 'webui-quality-home-'));
  t.after(() => removeLater(home));
  const server = await startServer({ root: repo.root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15e3);
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
  });
  await page.goto(`${server.url.replace(/\/$/u, '')}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, posts };
}

const named = (page, name) => {
  const view = page.locator('#view');
  return view.getByRole('tab', { name }).or(view.getByRole('link', { name })).or(view.getByRole('button', { name }));
};
const finding = (page) => page.locator('#view').getByText(SENTENCE).locator('visible=true').first();

void test('the Health view has no Code quality tab', OPTIONS, async (t) => {
  const { page } = await open(t, '#health');
  await page.locator('#view').getByRole('heading', { name: 'Health', exact: true }).waitFor();
  assert.equal(await named(page, /^\s*code quality\b/iu).count(), 0);
});

void test('#health/quality redirects to the Code quality lens, with the grade and the findings', OPTIONS, async (t) => {
  const { page } = await open(t, '#health/quality');
  await page.waitForFunction(() => /^#codebase\?(.*&)?lens=quality\b/u.test(location.hash));
  await page.locator('#view .cb-look').click();
  await page.locator('#view button.cb-finding').first().waitFor();
  const text = await page.locator('#view').innerText();
  await page.locator('#view button.cb-finding', { hasText: 'format.mjs' }).first().click();
  await finding(page).waitFor();
  assert.match(text, /\b2 issues\b/iu);
  assert.match(text, /grade\W{0,3}D\b|^\s*D\s*$/imu, 'the grade');
  assert.doesNotMatch(text, /\d\s?(min|h|hours?|minutes?)\b|time to fix/iu, 'no time to fix');
});

void test('Plan a fix of a file in Code quality seeds Plan, and creates no ticket', OPTIONS, async (t) => {
  const { page, posts } = await open(t, `#codebase?lens=quality&file=${FILE}`);
  await named(page, /plan a fix/iu).click();
  await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
  await page.locator('#view[data-view="plan"] textarea').first().waitFor();
  await sleep(2000);
  const seed = await page.evaluate(() =>
    [...document.querySelectorAll('#view input, #view textarea')].map((el) => el.value).join('\n'),
  );
  assert.ok(seed.includes('format.mjs'), `the file in: ${seed}`);
  assert.ok(seed.includes(SKILL), `the skill in: ${seed}`);
  assert.match(seed, /method[- ]complexity/iu);
  assert.deepEqual(
    posts.filter((p) => ['/plan/publish', '/ticket/quick', '/action'].includes(p)),
    [],
  );
});

void test(
  'the button to plan the fix of all the findings seeds Plan with every one, and creates no ticket',
  OPTIONS,
  async (t) => {
    const { page, posts } = await open(t, '#codebase?lens=quality&look=on');
    const all = page.locator('#view a.cb-plan-all');
    await all.waitFor();
    assert.match(await all.innerText(), /^Plan the fix of all \d+$/u);
    await all.click();
    await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
    await page.locator('#view[data-view="plan"] textarea').first().waitFor();
    await sleep(2000);
    const seed = await page.evaluate(() =>
      [...document.querySelectorAll('#view input, #view textarea')].map((el) => el.value).join('\n'),
    );
    assert.ok(seed.includes('format.mjs'), `the file in: ${seed}`);
    assert.ok(seed.includes(SKILL), `the skill in: ${seed}`);
    assert.deepEqual(
      posts.filter((p) => ['/plan/publish', '/ticket/quick', '/action'].includes(p)),
      [],
    );
  },
);
