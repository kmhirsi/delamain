import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');

let chrome = null;

async function browserMissing() {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    chrome = launchBrowser();
    await chrome;
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  }
}

const OPTIONS = { timeout: 90e3, skip: await browserMissing() };

after(async () => {
  await closeBrowser(await chrome?.catch(() => null));
});

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

const SETTINGS = { provider: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' };

const chatOf = (id, title, at, born) => ({ id, title, at, born, busy: at === 'work', updated: Date.now() + 1000 });

const threadOf = ({ id, title, busy }) => ({
  id,
  seq: 1,
  total: 2,
  changed: [
    [0, { kind: 'you', text: title, attach: [], rev: 1 }],
    [1, { kind: 'say', text: `The answer of ${id}.`, rev: 1 }],
  ],
  meta: { ...SETTINGS, busy, tasks: [], todos: [], limits: {}, skills: [], phase: busy ? 'think' : null },
  settings: SETTINGS,
});

async function chatRoutes(page, chats, posts) {
  await page.route('**/pet/threads', (route) =>
    route.fulfill({ json: { threads: chats.map((chat) => ({ ...chat, ...SETTINGS })) } }),
  );
  await page.route('**/pet/thread?*', async (route) => {
    const { searchParams } = new URL(route.request().url());
    const chat = chats.find(({ id }) => id === searchParams.get('id'));
    if (Number(searchParams.get('since')) >= 1) {
      await sleep(300);
      await route.fulfill({ json: { id: chat.id, seq: 1, same: true } }).catch(() => null);
      return;
    }
    await route.fulfill({ json: threadOf(chat) }).catch(() => null);
  });
  await page.route('**/pet/send', async (route) => {
    const { text } = route.request().postDataJSON();
    posts.push(['send', text]);
    await sleep(1500);
    chats.push(chatOf('d', text, 'work', 4));
    await route.fulfill({ json: { id: 'd' } }).catch(() => null);
  });
  await page.route('**/pet/stop', (route) => {
    posts.push(['stop']);
    return route.fulfill({ json: { ok: true } });
  });
}

async function open(t, chats) {
  const root = tempDir(t, 'webui-chats-');
  cpSync(FIXTURE, root, { recursive: true });
  const server = await startServer({
    root,
    port: 0,
    exec: async () => {
      await sleep(0);
      return { code: 0, out: '' };
    },
    spawn: () => {
      throw new Error('no process in this test');
    },
    home: tempDir(t, 'webui-chats-home-'),
  });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  await context.addInitScript(() => {
    localStorage.setItem('webui.pet.met', 'true');
    localStorage.setItem('webui.pet.orb', JSON.stringify({ x: 800, y: 420 }));
    localStorage.setItem('webui.pet.thread.health', JSON.stringify('a'));
    localStorage.setItem('webui.pet.since', String(Date.now() - 60e3));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const posts = [];
  await chatRoutes(page, chats, posts);
  await page.goto(`${server.url}#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, posts };
}

void test('chats run side by side: each is a bubble by the orb and a tab in the chat', OPTIONS, async (t) => {
  const { page, posts } = await open(t, [
    chatOf('a', 'Map the codebase', 'work', 1),
    chatOf('b', 'Write the config', 'need', 2),
    chatOf('c', 'Fix the lint errors', 'done', 3),
  ]);
  const bubble = (name) =>
    page.locator('.orbit-orb', { has: page.locator('.orbit-face') }).and(page.getByRole('button', { name }));
  await bubble(/Write the config\. Asks you/u).waitFor();
  await bubble(/Fix the lint errors\. New answer/u).click();
  await page.getByText('The answer of c.').waitFor();
  const tabs = page.locator('.pet-chat');
  const marks = () => tabs.evaluateAll((all) => all.map((tab) => tab.dataset.mark));
  assert.deepEqual(await marks(), ['work', 'need', 'done']);
  await tabs.filter({ hasText: 'Map the codebase' }).getByRole('button').first().click();
  await page.getByText('The answer of a.').waitFor();

  const box = page.locator('.pet-panel textarea');
  await box.fill('half a thought');
  await page.locator('.pet-head').getByRole('button', { name: 'New chat' }).click();
  await page
    .locator('#chat-menu')
    .getByRole('option', { name: /^Delamain/u })
    .click();
  assert.equal(await box.inputValue(), '', 'a new chat starts empty');
  assert.deepEqual(posts, [], 'a new chat stops no other');

  await box.fill('Why two stores?');
  await box.press('Enter');
  await tabs.filter({ hasText: 'Map the codebase' }).getByRole('button').first().click();
  assert.equal(await box.inputValue(), 'half a thought', 'the text waits in its chat');
  await tabs.filter({ hasText: 'Why two stores?' }).waitFor();
  assert.equal(await page.locator('.pet-chat[data-here]').innerText(), 'Map the codebase', 'an answer moves no one');
  assert.deepEqual(
    posts.map(([act]) => act),
    ['send'],
  );
});

void test('on Home, where the orb has its seat, a live chat still shows and opens with a press', OPTIONS, async (t) => {
  const { page } = await open(t, [chatOf('a', 'Map the codebase', 'work', 1), chatOf('c', 'Fix the lint', 'done', 3)]);
  await page.evaluate(() => {
    location.hash = '#home';
  });
  const chats = page.getByRole('region', { name: 'Live chats' });
  await chats.getByRole('button', { name: /Map the codebase.*Working/u }).waitFor();
  await chats.getByRole('button', { name: /Fix the lint.*New answer/u }).click();
  await page.getByText('The answer of c.').waitFor();
});
