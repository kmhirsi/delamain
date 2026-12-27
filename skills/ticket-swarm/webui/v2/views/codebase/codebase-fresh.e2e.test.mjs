import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
const OPTIONS = { timeout: 60e3, skip: SKIP };

after(async () => closeBrowser(await chrome?.catch(() => null)));

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function keepDrawn() {
  globalThis.drawn = new Set();
  const { fillText } = CanvasRenderingContext2D.prototype;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
    globalThis.drawn.add(String(text));
    return fillText.call(this, text, ...rest);
  };
}

async function open(t) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const home = mkdtempSync(path.join(tmpdir(), 'codebase-fresh-home-'));
  t.after(() => removeLater(home));
  const server = await startServer({ root: repo.root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  await context.addInitScript(keepDrawn);
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const answers = [];
  const gate = { answer: null, asked: 0 };
  await page.route(
    (url) => url.pathname === '/codebase',
    async (route) => {
      gate.asked += 1;
      if (gate.answer) {
        await gate.answer(route);
        return;
      }
      const response = await route.fetch();
      const body = await response.json();
      answers.push({ query: new URL(route.request().url()).search, sha: body.sha, updating: body.updating });
      await route.fulfill({ response, json: body });
    },
  );
  const show = async () => {
    await page.goto(`${server.url}#codebase`);
    await page.locator('#view .cb-canvas').waitFor();
  };
  const edit = () =>
    writeFileSync(
      path.join(repo.root, 'docs', 'MAP.md'),
      '# Game map\n\n## Late part\n\nA part named after the first look.\n\n- **All**: Every file. `webui/`, `saves/`\n',
    );
  const drawsLate = () => page.waitForFunction(() => globalThis.drawn.has('Late part'));
  return { page, answers, gate, show, edit, drawsLate, note: page.locator('#view .cb-behind') };
}

void test('an edit marks the map as out of date until the map of the edit is drawn', OPTIONS, async (t) => {
  const { page, gate, show, edit, drawsLate, note } = await open(t);
  await show();
  assert.equal(await note.count(), 0, 'the current map has no note');
  let go;
  const held = new Promise((resolve) => {
    go = resolve;
  });
  gate.answer = async (route) => {
    await held;
    await route.continue();
  };
  edit();
  await note.waitFor();
  assert.equal(await note.getAttribute('data-tone'), 'amber');
  assert.match(await note.textContent(), /out of date/u);
  assert.equal(await page.locator('#view .cb-canvas').count(), 1, 'the last map stays');
  go();
  await drawsLate();
  await note.waitFor({ state: 'detached' });
});

void test('a map newer than the last look at the disk is not called out of date', OPTIONS, async (t) => {
  const { gate, show, note } = await open(t);
  gate.answer = async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), sha: 'checkout-newer' } });
  };
  await show();
  await sleep(1500);
  assert.equal(await note.count(), 0);
  assert.equal(gate.asked, 1);
});

void test('a page opened after an edit shows the last map, marked, then the current one', OPTIONS, async (t) => {
  const { page, answers, show, edit, drawsLate, note } = await open(t);
  await show();
  await page.goto('about:blank');
  answers.length = 0;
  edit();
  await show();
  await drawsLate();
  await note.waitFor({ state: 'detached' });
  assert.equal(answers[0].query, '?now=1');
  assert.equal(answers[0].updating, true);
  assert.equal(answers.at(-1).updating, false);
  assert.notEqual(answers.at(-1).sha, answers[0].sha);
});

void test('a failed read keeps the old map under a red note, and is tried again on its own', OPTIONS, async (t) => {
  const { gate, show, edit, drawsLate, note } = await open(t);
  await show();
  gate.answer = (route) => route.fulfill({ status: 500, json: { error: 'the disk is full' } });
  edit();
  await note.filter({ hasText: 'the disk is full' }).waitFor();
  assert.equal(await note.getAttribute('data-tone'), 'red');
  assert.match(await note.textContent(), /out of date/u);
  const failed = gate.asked;
  await sleep(1000);
  assert.ok(gate.asked - failed <= 1, 'it waits between two tries');
  gate.answer = null;
  await drawsLate();
  await note.waitFor({ state: 'detached' });
});
