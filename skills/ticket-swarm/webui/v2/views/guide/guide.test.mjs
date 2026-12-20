import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../../../server/webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../../../fixtures/browser.mjs';
import { VIEWS } from '../../shell/router.mjs';
import { OWN_FILES } from '../../../../runner/interface-files.mjs';
import { CLAIMS_D, COMMANDS, MAP_E, OWN, RAIL, VIEW_GROUPS, WORDS, mapSummary, usd } from './guide.mjs';
import { removeLater } from '../../../../fixtures/remove-later.mjs';

const REPO = path.join(import.meta.dirname, '../../../../../..');
const FIXTURE = path.join(import.meta.dirname, '../../../..', 'fixtures', 'webui');
const SECTIONS = RAIL.flatMap(([, links]) => links.map(([id]) => id));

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

async function open(t, hash, { theme = 'dark', viewport = { width: 1440, height: 900 } } = {}) {
  const root = tempDir(t, 'webui-guide-');
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(path.join(root, 'package.json'), '{"name":"@kmhirsi/delamain"}');
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-guide-home-') });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ colorScheme: theme, viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(`${server.url}${hash}`);
  await page.waitForSelector('.gd .ui-main');
  return { page, errors };
}

void test('every command the guide names is a command of the CLI', () => {
  const cli = readFileSync(path.join(REPO, 'bin', 'cli.mjs'), 'utf8');
  for (const [name, line] of COMMANDS) {
    assert.match(cli, new RegExp(`^  delamain ${name}\\b`, 'mu'), name);
    assert.match(line, new RegExp(`^npx @kmhirsi/delamain ${name}\\b`, 'u'), line);
  }
});

const mapOf = (row) => [Number(row.costUsd.toFixed(3)), row.gate, row.entry];

void test('the map charts hold the fresh draw E as the study file has it', () => {
  const { rows } = JSON.parse(readFileSync(path.join(REPO, 'docs/discovery-study/e-final.json'), 'utf8'));
  const pick = { 'arm better': 'shards', tie: 'tie', 'tier3 better': 'tier3' };
  const repos = [...new Set(rows.map((row) => row.repo))];
  const want = repos.map((name) => {
    const tier3 = rows.find((row) => row.repo === name && row.arm === 'tier3');
    const shards = rows.find((row) => row.repo === name && row.arm === 'shards7+repair');
    return [name, mapOf(tier3), mapOf(shards), pick[shards.judge]];
  });
  assert.deepEqual(MAP_E, want);
});

void test('every number the guide gives as measured is in the studies', () => {
  const dir = path.join(REPO, 'docs/studies');
  const studies = [path.join(REPO, 'docs/DISCOVERY-PAPER.md'), ...readdirSync(dir).map((name) => path.join(dir, name))]
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  const { tier3, shards } = mapSummary();
  const numbers = [
    usd(shards.cost).slice(1),
    usd(tier3.cost).slice(1),
    shards.entry.toFixed(2),
    tier3.entry.toFixed(2),
    ...CLAIMS_D.flatMap(([, tiers]) => tiers.flatMap(([, value, cost]) => [value.toFixed(3), String(cost)])),
    ...CLAIMS_D.map(([, , scripts]) => scripts.toFixed(3)),
  ];
  for (const number of numbers) {
    assert.match(studies, new RegExp(`${number.replaceAll('.', String.raw`\.`)}(?!\\d)`, 'u'), number);
  }
});

void test('every view the guide names is a view of the router, and every word is in the glossary', () => {
  for (const [, , views] of VIEW_GROUPS) {
    for (const [view] of views) {
      assert.ok(VIEWS.includes(view), view);
    }
  }
  const glossary = readFileSync(path.join(REPO, 'GLOSSARY.md'), 'utf8');
  for (const [term] of WORDS) {
    assert.ok(glossary.includes(`**${term}**:`), term);
  }
});

void test(
  'the guide has its sections, each named in the rail, and its own place in the activity bar',
  OPTIONS,
  async (t) => {
    const { page, errors } = await open(t, '#guide');
    const ids = await page.locator('.ui-section').evaluateAll((all) => all.map((el) => el.id));
    assert.deepEqual(
      ids,
      SECTIONS.map((id) => `guide-${id}`),
    );
    const links = await page.locator('.ui-rail a').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
    assert.deepEqual(
      links,
      SECTIONS.map((id) => `#guide/${id}`),
    );
    assert.equal(await page.locator('.ui-rail a[aria-current]').getAttribute('href'), '#guide/start');
    assert.equal(await page.locator('nav.activity a[href="#guide"]').getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#guide-start .gd-flow > .gd-node').count(), 5);
    assert.equal(await page.locator('#guide-sight .gd-pipes > .gd-node').count(), 12);
    assert.equal(await page.locator('#guide-limits tbody tr').count(), 7);
    assert.equal(await page.locator('#guide-measured .stat').count(), 6);
    assert.equal(await page.locator('#guide-measured .track .dot').count(), 4 * MAP_E.length);
    assert.equal(await page.locator('#guide-measured .columns li').count(), 3);
    assert.equal(await page.locator('#guide-commands tbody tr').count(), COMMANDS.length);
    assert.deepEqual(errors, []);
  },
);

void test('a section link marks its rail entry and brings the section into view', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#guide/limits');
  assert.equal(await page.locator('.ui-rail a[aria-current]').getAttribute('href'), '#guide/limits');
  await page.locator('.ui-rail a[href="#guide/ux"]').click();
  await page.waitForFunction(
    () => document.querySelector('.ui-rail a[aria-current]')?.getAttribute('href') === '#guide/ux',
  );
  const top = await page.locator('#guide-ux').evaluate((el) => el.getBoundingClientRect().top);
  assert.ok(top >= 0 && top < 200, `the section starts at ${top}`);
  assert.deepEqual(errors, []);
});

void test('on a phone the guide stacks into one column and nothing runs off the side', OPTIONS, async (t) => {
  const { page, errors } = await open(t, '#guide', { theme: 'light', viewport: { width: 390, height: 844 } });
  const wide = await page.evaluate(() => document.querySelector('#view').scrollWidth > innerWidth + 1);
  assert.equal(wide, false);
  const direction = await page.locator('#guide-start .gd-flow').evaluate((el) => getComputedStyle(el).flexDirection);
  assert.equal(direction, 'column');
  assert.deepEqual(errors, []);
});

void test('the guide names each working file that Delamain keeps out of git, and no other', () => {
  assert.deepEqual(
    OWN.map(([file]) => file),
    OWN_FILES,
  );
});
