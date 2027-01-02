import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { planWalk } from '../../fixtures/plan-walk.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { SHELL, promptingPty } from '../../fixtures/terminal-stand-in.mjs';
import { terminalDir } from '../terminal/terminal-access.mjs';
import { terminalHost } from '../terminal/terminal-host.mjs';
import { findProfiles } from '../terminal/terminal-profiles.mjs';

const skip = await skipReason();
const OPTIONS = { timeout: 120e3, skip };

let browser = null;

before(async () => {
  browser = skip ? null : await launchBrowser();
});

after(() => closeBrowser(browser));

async function until(find, what) {
  for await (const wait of Array.from({ length: 600 }, () => 25)) {
    const found = find();
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error(`${what} did not come.`);
}

async function open(t, { width = 1440, height = 900, pty = promptingPty(), missing = {}, ...more } = {}) {
  const walk = await planWalk({ terminal: { pty, profiles: async () => [SHELL] } });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...more });
  t.after(async () => {
    await context.close();
    await walk.close();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/pet/options', async (route) => {
    const response = await route.fetch();
    const options = await response.json();
    const providers = options.providers.map((one) =>
      missing[one.id] ? { ...one, ready: false, why: missing[one.id] } : one,
    );
    await route.fulfill({ response, json: { ...options, providers } });
  });
  await page.goto(`${walk.url}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const row = page.locator('#chat-menu .plain-term');
  const choose = page.locator('#chat-new');
  const code = () => readFileSync(path.join(terminalDir(walk.home), `code-${new URL(walk.url).port}.txt`), 'utf8');
  const allow = async () => {
    await page.getByRole('textbox', { name: 'Code', exact: true }).fill(code());
    await page.getByRole('button', { name: 'Allow this browser' }).click();
  };
  const settle = (words) => {
    mkdirSync(terminalDir(walk.home), { recursive: true });
    writeFileSync(path.join(terminalDir(walk.home), 'settings.json'), JSON.stringify(words));
  };
  return { ...walk, pty, page, errors, row, choose, allow, settle };
}

const whole = (row) => row.getByRole('option', { name: /^In a terminal/u });
const typed = (child) => child.written.join('');

test('In a terminal asks for the code once, then starts claude, and agy in a tab of its own', OPTIONS, async (t) => {
  const { page, pty, root, row, choose, allow, errors } = await open(t);
  await choose.click();
  await row.locator('.plain-word').first().waitFor();
  assert.equal(await row.innerText(), 'In a terminal\nThe real claude or agy, in the panel below');
  await whole(row).click();
  await page.getByText('Allow this browser once').waitFor();
  assert.equal(pty.made.length, 0, 'nothing starts in a browser that is not allowed yet');
  await allow();
  await until(() => pty.made[0]?.written.length, 'claude');
  assert.equal(pty.made[0].options.cwd, root);
  await page.getByRole('tab', { name: 'claude', exact: true }).waitFor();

  await choose.click();
  await row.getByRole('option', { name: 'Start agy in a terminal' }).click();
  await until(() => pty.made[1]?.written.length, 'agy');
  await page.locator('.tm-tab[aria-selected="true"]', { hasText: 'agy' }).waitFor();
  assert.deepEqual(pty.made.map(typed), ['claude\r', 'agy\r']);
  await page.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));

  await page.reload();
  await page.getByRole('tab', { name: 'agy', exact: true }).waitFor();
  assert.equal(pty.made.length, 2, 'a reload starts nothing');
  assert.deepEqual(errors, []);
});

test('an app that runs and an agent each get a tab of their own', OPTIONS, async (t) => {
  const { page, pty, root, row, choose, allow, errors } = await open(t);
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'shop', scripts: { dev: 'node site.cjs' } }));
  await page.getByRole('button', { name: 'Choose what to run' }).click();
  await page.getByText('Allow this browser once').waitFor();
  await allow();
  await page.locator('#run-menu').getByText('Found in package.json', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#run-app .run-go').click();
  await page.getByRole('dialog', { name: 'Run app' }).getByRole('button', { name: 'Run it' }).click();
  await page.locator('.tm-tab-name', { hasText: 'App' }).waitFor();
  assert.equal(pty.made.length, 1);

  await choose.click();
  await row.getByRole('option', { name: 'Start agy in a terminal' }).click();
  await until(() => pty.made[1]?.written.length, 'agy');
  await page.locator('.tm-tab[aria-selected="true"]', { hasText: 'agy' }).waitFor();
  assert.equal(typed(pty.made[1]), 'agy\r');
  assert.equal(pty.made[1].options.cwd, root);
  assert.equal(await page.locator('.tm-tab').count(), 2);
  assert.equal(pty.made.length, 2);
  assert.deepEqual(errors, []);
});

test('a plain chat stands above the terminal, not over it, wherever the orb is', OPTIONS, async (t) => {
  const { page, row, choose, allow, pty } = await open(t);
  const orb = await page.locator('.pet-orb').boundingBox();
  await page.mouse.move(orb.x + orb.width / 2, orb.y + orb.height / 2);
  await page.mouse.down();
  await page.mouse.move(200, 300, { steps: 6 });
  await page.mouse.up();
  await choose.click();
  await page.getByRole('option', { name: /^Claude Code/u }).click();
  const chat = page.locator('.plain-chat');
  await chat.waitFor();
  await choose.click();
  await whole(row).click();
  await allow();
  await until(() => pty.made[0]?.written.length, 'claude');
  const [box, dock] = [await chat.boundingBox(), await page.locator('#terminal').boundingBox()];
  assert.ok(box.y + box.height <= dock.y, `${box.y + box.height} is under ${dock.y}`);
});

test('a hidden panel forgets what it was asked to start', OPTIONS, async (t) => {
  const { page, row, choose, allow, pty } = await open(t);
  await choose.click();
  await whole(row).click();
  await page.getByText('Allow this browser once').waitFor();
  await page.locator('#terminal-open').click();
  await page.locator('#terminal-open').click();
  await allow();
  await until(() => pty.made.length, 'The shell');
  await page.getByRole('tab', { name: SHELL.name }).waitFor();
  assert.deepEqual(pty.made.map(typed), ['']);
});

const off = async (at, words) => {
  await at.choose.click();
  await at.row.getByText(words).waitFor();
  assert.equal(await whole(at.row).isDisabled(), true);
  assert.equal(await at.row.locator('.plain-word').count(), 0);
  await at.page.keyboard.press('Escape');
};

test('the row says why it is off: the setting, the terminal part, the programs', OPTIONS, async (t) => {
  const at = await open(t);
  await at.choose.click();
  await at.row.locator('.plain-word').first().waitFor();
  await at.page.keyboard.press('Escape');
  at.settle({ on: false });
  await off(at, 'The terminal is off.');
  await off(await open(t, { pty: null }), 'The terminal part of Delamain is not installed for this system.');
  const none = { claude: 'claude CLI not found.', antigravity: 'agy CLI not found.' };
  await off(await open(t, { missing: none }), none.claude);
});

test('Escape closes the menu and gives the focus back to its button', OPTIONS, async (t) => {
  const { page, choose, row } = await open(t);
  await choose.click();
  await row.waitFor();
  await page.keyboard.press('Escape');
  await row.waitFor({ state: 'hidden' });
  assert.equal(await choose.evaluate((el) => el === document.activeElement), true);
});

test('with one program missing, the row starts the other', OPTIONS, async (t) => {
  const { row, choose, allow, pty } = await open(t, { missing: { claude: 'claude CLI not found.' } });
  await choose.click();
  assert.equal(await row.getByRole('option', { name: 'Start claude in a terminal' }).isDisabled(), true);
  await whole(row).click();
  await allow();
  await until(() => pty.made[0]?.written.length, 'agy');
  assert.equal(typed(pty.made[0]), 'agy\r');
});

for (const width of [375, 320]) {
  test(`on a phone of ${width} px the row starts agy, and no chat covers the terminal`, OPTIONS, async (t) => {
    const phone = { width, height: 740, hasTouch: true, isMobile: true };
    const { page, row, choose, allow, pty, errors } = await open(t, phone);
    await choose.tap();
    await page.getByRole('option', { name: /^Claude Code/u }).tap();
    const chat = page.locator('.plain-chat');
    await chat.getByRole('button', { name: 'New chat' }).tap();
    await row.getByRole('option', { name: 'Start agy in a terminal' }).tap();
    await chat.waitFor({ state: 'detached' });
    const button = await page.getByRole('button', { name: 'Allow this browser' }).boundingBox();
    assert.ok(button.x >= 0 && button.x + button.width <= width, 'the button is on the screen');
    await allow();
    await until(() => pty.made[0]?.written.length, 'agy');
    assert.equal(typed(pty.made[0]), 'agy\r');
    assert.equal(
      await page.locator('#terminal').evaluate((el) => el.contains(document.elementFromPoint(150, 300))),
      true,
    );
    await choose.tap();
    const [term, other] = [await row.boundingBox(), await page.locator('#chat-menu > .ck-opt').first().boundingBox()];
    assert.ok(term.height <= other.height + 8, `the row is ${term.height} px high, another is ${other.height}`);
    await whole(row).tap({ position: { x: 60, y: 10 } });
    await until(() => pty.made[1]?.written.length, 'claude');
    await page.waitForFunction(() => {
      const el = document.querySelector('.tm-tab-seat[data-on]');
      const [name, strip] = [el.querySelector('.tm-tab-name'), el.parentElement].map((one) =>
        one.getBoundingClientRect(),
      );
      return el.textContent.endsWith('claude') && name.left >= strip.left && name.left < strip.right - 16;
    });
    await page.waitForTimeout(500);
    const [name, strip] = [
      await page.locator('.tm-tab-seat[data-on] .tm-tab-name').boundingBox(),
      await page.locator('.tm-tabs').boundingBox(),
    ];
    assert.ok(name.x >= strip.x && name.x < strip.x + strip.width - 16, 'the new tab stays on the screen');
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= width);
    assert.deepEqual(errors, []);
  });
}

test('a real shell runs the program of that name, in the repo folder', { timeout: 60e3 }, async (t) => {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'chat-terminal-')));
  const [root, home, bin] = ['repo', 'home', 'bin'].map((name) => path.join(base, name));
  for (const dir of [root, home, bin]) {
    mkdirSync(dir);
  }
  const windows = process.platform === 'win32';
  const file = path.join(bin, windows ? 'agy.cmd' : 'agy');
  writeFileSync(file, windows ? '@echo off\r\necho stand-in> here.txt\r\n' : '#!/bin/sh\necho stand-in > here.txt\n');
  chmodSync(file, 0o755);
  writeFileSync(path.join(home, '.profile'), `PATH='${bin}':$PATH\n`);
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME };
  Object.assign(process.env, { PATH: `${bin}${path.delimiter}${saved.PATH}`, HOME: home });
  const shells = await findProfiles();
  const wanted = windows ? 'cmd' : 'bash';
  const profile = shells.find(({ id }) => id === wanted);
  const settings = { read: () => ({ profile: wanted, prompt: 'delamain' }) };
  const pairs = { count: () => 1 };
  const host = terminalHost({ root, home, settings, pairs, recheck: () => null, profiles: async () => [profile] });
  t.after(() => {
    host.close();
    process.env.PATH = saved.PATH;
    if (saved.HOME === undefined) {
      Reflect.deleteProperty(process.env, 'HOME');
    } else {
      process.env.HOME = saved.HOME;
    }
    removeLater(base);
  });
  const client = { id: 'test', remote: false, send: () => null };
  await host.take(client, { t: 'open', agent: 'antigravity' });
  await until(() => existsSync(path.join(root, 'here.txt')), 'The file of the stand-in');
});
