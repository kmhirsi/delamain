import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { chatAgent, planWalk } from '../../fixtures/plan-walk.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startServer } from '../server/webui-server.mjs';
import { answers } from './run-address.mjs';

let browser = null;
after(() => closeBrowser(browser));

const SITE = `
const server = require('node:http').createServer((req, res) => {
  res.end('hello');
  if (req.url === '/fall') {
    console.error('Error: the till is empty');
    setTimeout(() => process.exit(1), 50);
  }
});
server.listen(process.env.PORT || 0, '127.0.0.1', () => console.log('Local: http://localhost:' + server.address().port + '/'));
`;

const pack = (scripts) => JSON.stringify({ name: 'shop', scripts });

async function open(t, viewport = { width: 1280, height: 800 }) {
  const base = mkdtempSync(path.join(tmpdir(), 'run-app-e2e-'));
  t.after(() => removeLater(base));
  const [root, home] = [path.join(base, 'shop'), path.join(base, 'home')];
  mkdirSync(path.join(root, 'api'), { recursive: true });
  mkdirSync(home);
  writeFileSync(path.join(root, 'index.html'), '<title>Shop</title>');
  writeFileSync(path.join(root, 'site.cjs'), SITE);
  writeFileSync(path.join(root, 'package.json'), pack({ dev: 'node site.cjs' }));
  writeFileSync(path.join(root, 'api', 'package.json'), pack({ dev: 'node -e "process.exit(4)"' }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'trunk');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'Shop');
  git('worktree', 'add', '-q', '-b', 'agent/basket', path.join(base, 'basket'));
  const server = await startServer({ root, home, port: 0 });
  t.after(server.close);
  browser ??= await launchBrowser();
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(server.url);
  return { page, root, server, allow: () => allowIn(page, { home, url: server.url }) };
}

async function allowIn(page, { home, url }) {
  await page.getByText('Allow this browser once').waitFor();
  const file = path.join(home, '.claude', 'swarm', 'terminal', `code-${new URL(url).port}.txt`);
  await page.getByRole('textbox', { name: 'Code' }).fill(readFileSync(file, 'utf8'));
  await page.getByRole('button', { name: 'Allow this browser' }).click();
}

const row = (page, name) => page.locator('.run-row', { has: page.locator('b', { hasText: name }) });

test('Run app: allow, look at the command, start, open, stop, a crash with its question, and what is kept', async (t) => {
  const { page, allow, server } = await open(t);
  const go = page.locator('#run-app .run-go');
  await page.getByRole('button', { name: 'Choose what to run' }).click();
  await allow();
  await page.locator('#run-menu').getByText('Found in package.json', { exact: true }).waitFor();
  assert.equal(await page.locator('.tm-pane').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('#run-menu').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Start Web app' }).click();
  const ask = page.getByRole('dialog', { name: 'Run app' });
  await ask.getByText('Run this command?').waitFor();
  assert.match(await ask.textContent(), /npm run dev.*node site\.cjs/su);
  await ask.getByRole('button', { name: 'Not now' }).click();
  assert.equal(await page.locator('.tm-pane').count(), 0);
  await go.click();
  await ask.getByRole('button', { name: 'Run it' }).click();
  const link = page.locator('.run-at');
  await link.waitFor();
  const url = await link.getAttribute('href');
  assert.equal(await (await fetch(url)).text(), 'hello');
  await page.locator('.tm-tab-name', { hasText: 'Web app' }).waitFor();
  assert.equal(await go.getAttribute('title'), 'Stop Web app');

  await page.reload();
  await link.waitFor();
  assert.equal(await (await fetch(url)).text(), 'hello');
  await page.getByRole('button', { name: 'Restart Web app' }).click();
  await page.waitForFunction((old) => {
    const now = document.querySelector('.run-at')?.href;
    return now && !now.startsWith(old);
  }, url);
  assert.equal(await page.locator('.tm-tab').count(), 1);
  assert.equal(await answers(Number(new URL(url).port)), false);

  await go.click();
  await page.getByRole('button', { name: 'Start Web app again' }).waitFor();
  assert.equal(await page.locator('.tm-crash').isVisible(), false);
  await page.getByRole('button', { name: 'Start Web app', exact: true }).click();
  await link.waitFor();
  await fetch(`${await link.getAttribute('href')}/fall`);
  await page.locator('.tm-crash', { hasText: 'Web app stopped by itself.' }).waitFor();
  await page.getByRole('button', { name: 'Ask Delamain why' }).click();
  const field = page.locator('.ck-input:visible');
  await page.waitForFunction(() =>
    /till is empty/u.test(
      document.querySelector('.pet-panel .ck-input')?.value ??
        document.querySelector('.pet-panel .ck-input')?.textContent ??
        '',
    ),
  );
  assert.equal(await field.count(), 1);
  await server.close();
});

test("Run app: one by hand, changed and removed, and an agent's version beside yours", async (t) => {
  const { page, allow } = await open(t);
  await page.getByRole('button', { name: /^What to run/u }).click();
  await allow();
  const menu = page.locator('#run-menu');
  await menu.getByRole('button', { name: 'Add by hand' }).click();
  await menu.getByLabel('Name', { exact: true }).fill('Till');
  await menu.getByRole('textbox', { name: 'Command' }).fill('node site.cjs');
  await menu.getByLabel('Address').fill('example.com');
  await menu.getByRole('button', { name: 'Save' }).click();
  await menu.getByText('The address is on this computer').waitFor();
  await menu.getByLabel('Address').fill('');
  await menu.getByRole('button', { name: 'Save' }).click();
  await row(page, 'Till').getByText('By you').waitFor();
  await page.locator('#run-app .run-name', { hasText: 'Till' }).waitFor();
  await row(page, 'Till').getByRole('button', { name: 'Start Till' }).click();
  await page.locator('.run-at').waitFor();

  await page.getByRole('button', { name: /^What to run/u }).click();
  await menu.getByRole('button', { name: "The agent's worktree" }).click();
  await menu.getByText('on its own port beside yours').waitFor();
  assert.match(await menu.textContent(), /agent\/basket/u);
  await row(page, 'Till').getByRole('button', { name: 'Start Till' }).click();
  await page.locator('.tm-tab-name', { hasText: 'Till, agent' }).waitFor();
  await page.locator('#run-app .run-name', { hasText: 'Till, agent' }).waitFor();
  await page.locator('.run-at', { hasText: 'localhost:3' }).waitFor();
  assert.equal(await page.locator('.tm-tab').count(), 2);

  await page.getByRole('button', { name: /^What to run/u }).click();
  await row(page, 'Till').getByRole('button', { name: 'Change Till' }).click();
  await menu.getByRole('button', { name: 'Remove' }).click();
  await row(page, 'Till').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.run-at').length === 0);
});

test('Run app: Delamain offers the command in the chat, and the owner adds it and starts it', async (t) => {
  const offer = { name: 'Notes', command: 'node till.cjs', address: 'localhost:3000' };
  const walk = await planWalk({ chat: chatAgent({ offer }) });
  t.after(walk.close);
  writeFileSync(path.join(walk.root, 'till.cjs'), SITE);
  browser ??= await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  t.after(() => page.close());
  await page.goto(walk.url);
  await page.getByRole('button', { name: /^What to run/u }).click();
  await allowIn(page, walk);
  await page.getByRole('button', { name: 'Ask Delamain to set it up' }).click();
  const field = page.locator('.pet-panel .ck-input');
  await field.waitFor();
  assert.equal(walk.chat.heard.length, 0);
  await field.press('Enter');
  const card = page.getByRole('group', { name: 'A command for Run app' });
  assert.match(await card.textContent(), /node till\.cjs.*Nothing is added until you accept/su);
  assert.equal(await page.locator('#run-app .run-name', { hasText: 'Notes' }).count(), 0);
  await card.getByRole('button', { name: 'Add it' }).click();
  await page.getByText('Added: Notes.').waitFor();
  assert.equal(await page.locator('.tm-pane').count(), 0);
  await page.getByRole('button', { name: 'Start Notes' }).click();
  await page.locator('.tm-tab-name', { hasText: 'Notes' }).waitFor();
  await page.locator('.run-at').waitFor();
});

test('Run app on a phone: one button opens the sheet, and nothing is wider than the screen', async (t) => {
  for await (const width of [375, 320]) {
    const { page, allow } = await open(t, { width, height: 740 });
    const more = page.getByRole('button', { name: /^What to run/u });
    assert.equal(await page.locator('.run-go').isVisible(), false);
    await more.click();
    await allow();
    await row(page, 'Web app').waitFor();
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('.titlebar > *, #run-menu, #run-menu *')]
        .filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth + 1)
        .map((el) => el.id || el.className),
    );
    assert.deepEqual(wide, []);
    await row(page, 'Web app').getByRole('button', { name: 'Start Web app' }).click();
    await page.getByRole('button', { name: 'Run it' }).click();
    await page.locator('.tm-tab-name', { hasText: 'Web app' }).waitFor();
    await page.getByRole('button', { name: 'What to run: Web app runs' }).waitFor();
  }
});
