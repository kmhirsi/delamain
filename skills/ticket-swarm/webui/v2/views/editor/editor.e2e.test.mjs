import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../../../../fixtures/architecture-harness.mjs';
import { closeBrowser, launchBrowser } from '../../../../fixtures/browser.mjs';
import { removeLater } from '../../../../fixtures/remove-later.mjs';
import { startServer } from '../../../server/webui-server.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}
process.env.CLAUDE_BIN = process.execPath;

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();
const chrome = HAS_PLAYWRIGHT ? launchBrowser() : null;
const SKIP = HAS_PLAYWRIGHT
  ? await chrome.then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 90e3, skip: SKIP };
const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'node_modules');
const SUM = 'helpers/sum.mjs';
const USE = 'webui/use.mjs';
const PAGE = 'webui/page.svelte';
const CODE = {
  [SUM]: 'export function addUp(a, b) {\n  return a + b;\n}\n\nexport const last = 9;\n',
  [USE]: "import { addUp } from '../helpers/sum.mjs';\n\nexport const three = addUp(1, 2);\n",
  'webui/say.mjs':
    '/** Greets a person.\n * @param {string} name Who to greet.\n */\nexport const greet = (name) => name.trim();\n\ngreet("a");\n',
  [PAGE]: '<p>Hello</p>\n',
  '.prettierrc': '{ "singleQuote": true }\n',
  '.oxlintrc.json': '{ "rules": { "no-debugger": "error" } }\n',
  '.gitignore': 'node_modules\n',
};

after(async () => closeBrowser(await chrome?.catch(() => null)));

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

function agentThatAnswers(result) {
  return () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill() {},
    });
    child.stdin.resume();
    child.stdin.on('end', () => {
      child.stdout.end(JSON.stringify({ result, total_cost_usd: 0.01 }), () => setImmediate(() => child.emit('close')));
    });
    return child;
  };
}

async function open(t, { answer = '', viewport = { width: 1600, height: 950 } } = {}) {
  const repo = makeArchitectureRepo();
  const home = mkdtempSync(path.join(tmpdir(), 'editor-e2e-home-'));
  for (const [file, text] of Object.entries(CODE)) {
    mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
    writeFileSync(path.join(repo.root, file), text);
  }
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo.root });
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('commit', '-qm', 'Add the sums');
  const link = path.join(repo.root, 'node_modules');
  symlinkSync(MODULES, link, 'junction');
  const server = await startServer({ root: repo.root, port: 0, exec, spawn: agentThatAnswers(answer), home });
  t.after(async () => {
    await server.close();
    unlinkSync(link);
    repo.cleanup();
    removeLater(home);
  });
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${server.url}#codebase`);
  await page.locator('#view .cb-canvas').waitFor();
  const full = (file) => path.join(repo.root, file);
  return { page, full, read: (file) => readFileSync(full(file), 'utf8') };
}

async function pick(page, name) {
  await page.keyboard.press('ControlOrMeta+p');
  await page.locator('.ed-quick').waitFor();
  await page.keyboard.type(name);
  await page.locator('.ed-quick-list button', { hasText: name }).first().waitFor();
  await page.keyboard.press('Enter');
  await tab(page, name).waitFor();
  await page.locator('.ed-group .view-line').first().waitFor();
}

const tab = (page, name) => page.getByRole('tab', { name });
const codeOf = async (page) => {
  const all = await page.locator('.ed-group .view-line').allInnerTexts();
  return all.join('\n').replaceAll('\u00A0', ' ');
};
const unsaved = (page) => page.locator('.ed-menu > summary', { hasText: 'unsaved' });
const typeAtEnd = async (page, text) => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.type(text);
};

async function until(check, words) {
  for await (const wait of Array.from({ length: 100 }, () => 100)) {
    if (await check()) {
      return;
    }
    await sleep(wait);
  }
  assert.fail(words);
}

void test('an edit survives a reload, and a save writes the file', OPTIONS, async (t) => {
  const { page, read } = await open(t);
  await pick(page, 'sum.mjs');
  await typeAtEnd(page, 'export const more = 10;\n');
  await unsaved(page).waitFor();
  assert.equal(read(SUM), CODE[SUM], 'nothing is written before a save');
  await sleep(1000);
  await page.reload();
  await unsaved(page).waitFor();
  await until(async () => (await codeOf(page)).includes('more = 10'), 'the draft comes back');
  await page.locator('.ed-group .view-line').first().click();
  await page.keyboard.press('ControlOrMeta+s');
  await until(() => read(SUM).includes('export const more = 10;\n'), 'the file is saved');
  await unsaved(page).waitFor({ state: 'detached' });
});

void test('two files stand side by side, and hiding them loses nothing', OPTIONS, async (t) => {
  const { page } = await open(t);
  await pick(page, 'sum.mjs');
  await typeAtEnd(page, '// kept');
  await page.keyboard.press('ControlOrMeta+\\');
  await until(async () => (await page.locator('.ed-group').count()) === 2, 'a second panel');
  await pick(page, 'use.mjs');
  await page.getByRole('button', { name: 'Hide the files. Nothing is lost' }).click();
  await page.locator('#files').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /unsaved/u }).click();
  await page.locator('#files').waitFor();
  assert.equal(await page.locator('.ed-group').count(), 2);
  await until(async () => (await codeOf(page)).includes('// kept'), 'the edit is still there');
});

void test('a file changed on disk is never overwritten, and both changes merge', OPTIONS, async (t) => {
  const { page, full, read } = await open(t);
  await pick(page, 'sum.mjs');
  await typeAtEnd(page, 'export const mine = 1;\n');
  const theirs = CODE[SUM].replace('a + b', 'b + a');
  writeFileSync(full(SUM), theirs);
  await page.getByText('This file changed on disk while you edited it').waitFor();
  assert.equal(read(SUM), theirs);
  await page.getByRole('button', { name: /Merge both/u }).click();
  await until(async () => (await codeOf(page)).includes('b + a'), 'the change of the disk is in the text');
  assert.ok((await codeOf(page)).includes('mine = 1'));
  await page.locator('.ed-group .view-line').first().click();
  await page.keyboard.press('ControlOrMeta+s');
  await until(() => read(SUM).includes('b + a') && read(SUM).includes('mine = 1'), 'both changes are saved');
});

void test('no tool of the repo runs before it is trusted, then a save formats', OPTIONS, async (t) => {
  const { page, read } = await open(t);
  await pick(page, 'sum.mjs');
  const trust = page.getByRole('button', { name: 'Trust this repo' });
  await trust.waitFor();
  await typeAtEnd(page, 'export const a   =   "x";\n');
  await page.keyboard.press('ControlOrMeta+s');
  await until(() => read(SUM).includes('a   =   "x"'), 'the save keeps the text as it is');
  await trust.click();
  await trust.waitFor({ state: 'detached' });
  await page.locator('.ed-group .view-line').first().click();
  await typeAtEnd(page, 'debugger;\n');
  await page.locator('.squiggly-error').first().waitFor();
  await page.keyboard.press('ControlOrMeta+s');
  await until(() => read(SUM).includes("export const a = 'x';"), 'the save formats');
});

void test('a rename changes each file that uses the name', OPTIONS, async (t) => {
  const { page, read } = await open(t);
  await pick(page, 'sum.mjs');
  await page.keyboard.press('ControlOrMeta+f');
  await page.locator('.find-widget.visible').waitFor();
  await page.keyboard.type('addUp');
  await until(async () => (await page.locator('.find-widget .matchesCount').innerText()) === '1 of 1', 'found');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F2');
  await page.waitForFunction(() => document.activeElement?.closest('.rename-box'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('total');
  await page.keyboard.press('Enter');
  await page.locator('.ed-menu > summary', { hasText: '2 unsaved' }).click();
  await page.getByRole('button', { name: /Save all/u }).click();
  await until(() => read(USE).includes('three = total(1, 2)') && read(SUM).includes('function total('), 'both saved');
});

void test('an agent change waits for Accept, and Refuse leaves the file alone', OPTIONS, async (t) => {
  const { page } = await open(t, { answer: '<part>\nexport const last = 10;\n</part>' });
  await pick(page, 'sum.mjs');
  await page.getByRole('button', { name: 'Trust this repo' }).click();
  const ask = async () => {
    await page.keyboard.press('Control+g');
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+i');
    await page.locator('.ed-ask').waitFor();
    await page.keyboard.type('Make it ten');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Accept' }).waitFor();
  };
  await page.locator('.ed-group .view-line').first().click();
  await ask();
  await page.getByRole('button', { name: 'Refuse' }).click();
  await page.getByRole('button', { name: 'Accept' }).waitFor({ state: 'detached' });
  assert.equal(await unsaved(page).count(), 0);
  await ask();
  await page.getByRole('button', { name: 'Accept' }).click();
  await until(async () => (await codeOf(page)).includes('last = 10'), 'the change is in the text');
  await unsaved(page).waitFor();
});

void test('the list of suggestions shows types and docs, and closing the docs is remembered', OPTIONS, async (t) => {
  const { page } = await open(t);
  await pick(page, 'say.mjs');
  const docs = page.locator('.suggest-details-container');
  const suggest = async () => {
    await typeAtEnd(page, '"a".');
    await page.locator('.suggest-widget.visible .monaco-list-row', { hasText: 'charAt' }).waitFor();
  };
  await suggest();
  await docs.filter({ hasText: /[a-z]{4}/iu }).waitFor();
  const row = page.locator('.suggest-widget.visible .monaco-list-row', { hasText: 'charAt' });
  await until(async () => {
    if (/\(pos: number\): string/u.test(await row.innerText())) {
      return true;
    }
    await page.keyboard.press('Escape');
    await row.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+Space');
    await row.waitFor();
    return false;
  }, 'the type on the row');
  await docs.waitFor();
  await page.keyboard.press('Control+Space');
  await docs.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.ed-group .view-line').first().click();
  await suggest();
  assert.equal(await docs.isVisible(), false);
});

void test('a hover shows the docs and leads to the definition and the map', OPTIONS, async (t) => {
  const { page } = await open(t);
  await pick(page, 'say.mjs');
  const word = page
    .locator('.ed-group .view-line', { hasText: 'greet("a")' })
    .locator('span', { hasText: 'greet' })
    .last();
  const hover = page.locator('.monaco-hover', { hasText: 'Greets a person.' });
  await until(async () => {
    await page.mouse.move(0, 0);
    await word.hover();
    return hover.waitFor({ timeout: 10e3 }).then(
      () => true,
      () => false,
    );
  }, 'the docs of the word');
  assert.match(await hover.innerText(), /Go to say\.mjs:4 · Show on the map/u);
  const line = await page.locator('.ed-group .view-line', { hasText: 'greet("a")' }).boundingBox();
  const box = await hover.boundingBox();
  assert.ok(box.y + box.height <= line.y + 1);
  await hover.getByText('Go to say.mjs:4').click();
  await page.locator('.ed-foot', { hasText: 'Ln 4' }).waitFor();
});

void test('help for a language is offered once, downloads nothing by itself and is listed', OPTIONS, async (t) => {
  const { page } = await open(t);
  const asked = [];
  page.on('request', (one) => asked.push(new URL(one.url()).pathname));
  await pick(page, 'page.svelte');
  await page.getByRole('button', { name: 'Trust this repo' }).click();
  const offer = page.locator('.ed-note', { hasText: 'Install help for Svelte?' });
  await offer.waitFor();
  assert.match(await offer.innerText(), /MB to download · MIT and Apache-2\.0 · from the npm registry/u);
  await offer.getByRole('button', { name: 'Never for Svelte' }).click();
  await offer.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.ed-group .view-line').first().waitFor();
  assert.equal(await offer.count(), 0);
  await page.locator('.ed-foot .ed-lang').click();
  const row = page.locator('.ed-server[data-id="svelte"]');
  await row.getByRole('button', { name: 'Install' }).waitFor();
  assert.match(await row.innerText(), /Not installed/u);
  assert.ok(!asked.includes('/editor/languages/install'));
});

void test('the orb and its chat keep clear of an open file, and the orb goes back', OPTIONS, async (t) => {
  const { page } = await open(t);
  const orb = page.locator('.pet-orb').first();
  await orb.waitFor();
  const { x: before } = await orb.boundingBox();
  await pick(page, 'say.mjs');
  const dock = await page.locator('.ed-dock').boundingBox();
  const clear = async (one) => {
    const { x, width } = await one.boundingBox();
    return x + width <= dock.x;
  };
  await until(() => clear(orb), 'the orb stays over the file');
  await orb.click();
  const panel = page.locator('.pet-panel');
  await panel.waitFor();
  await until(() => clear(panel), 'the chat opens over the file');
  await page
    .locator('.pet-panel')
    .getByRole('button', { name: /^Close/u })
    .first()
    .click();
  await tab(page, 'say.mjs').click();
  await page.getByRole('button', { name: /^Hide/u }).click();
  await until(async () => Math.abs((await orb.boundingBox()).x - before) < 2, 'the orb does not go back');
});

void test('a changed block is put back, and lint is fixed on save when that is on', OPTIONS, async (t) => {
  const { page, full, read } = await open(t);
  writeFileSync(full('.oxlintrc.json'), '{ "rules": { "prefer-const": "error" } }\n');
  await pick(page, 'sum.mjs');
  await page.getByRole('button', { name: 'Trust this repo' }).click();
  await page.locator('.ed-group .view-line').last().click();
  await typeAtEnd(page, 'export const extra = 1;');
  await page.locator('.ed-line').first().click();
  await page.getByRole('button', { name: 'Put back' }).click();
  await until(async () => (await unsaved(page).count()) === 0, 'the file still differs');
  await page.locator('.ed-bar summary').last().click();
  await page.getByLabel('Fix lint on save').check();
  await page.keyboard.press('Escape');
  await page.locator('.ed-group .view-line').last().click();
  await typeAtEnd(page, 'let more = 1;\nexport { more };');
  await page.keyboard.press('ControlOrMeta+s');
  await until(async () => (await unsaved(page).count()) === 0, 'the file was not saved');
  assert.equal(read(SUM), `${CODE[SUM]}const more = 1;\nexport { more };\n`);
});

void test('a small edit works on the width of a phone', OPTIONS, async (t) => {
  const { page, read } = await open(t, { viewport: { width: 390, height: 844 } });
  await pick(page, 'sum.mjs');
  const wide = await page.locator('#files').evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(wide <= 390 && wide > 380, `${wide} px`);
  await typeAtEnd(page, '// small');
  await unsaved(page).click();
  await page.getByRole('button', { name: /Save all/u }).click();
  await until(() => read(SUM).includes('// small'), 'saved');
});
