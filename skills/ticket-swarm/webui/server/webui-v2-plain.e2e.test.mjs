import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { chatAgent, planWalk } from '../../fixtures/plan-walk.mjs';

const skip = await skipReason();
const OPTIONS = { timeout: 120e3, skip };

let browser = null;

before(async () => {
  browser = skip ? null : await launchBrowser();
});

after(() => closeBrowser(browser));

const say = async (at, text) => {
  await at.getByRole('textbox').fill(text);
  await at.getByRole('textbox').press('Enter');
  await at.locator('.talk-you').filter({ hasText: text }).waitFor();
};

async function open(t, { width = 1440, height = 900, ...more } = {}) {
  const walk = await planWalk({ chat: chatAgent({ paceMs: 50 }) });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...more });
  t.after(async () => {
    await context.close();
    await walk.close();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${walk.url}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const menu = page.locator('#chat-menu');
  const pick = (name) => menu.getByRole('option', { name }).click();
  const plain = async (name) => {
    await page.locator('#chat-new').click();
    await pick(name);
  };
  const chat = (name) => page.getByRole('dialog', { name: `${name}, a plain chat` });
  return { ...walk, page, errors, menu, pick, plain, chat };
}

const CLAUDE = /^Claude Code/u;
const AGY = /^Antigravity/u;

test('two plain chats stand side by side, each with its own agent and only the repo', OPTIONS, async (t) => {
  const { page, errors, plain, pick, chat } = await open(t);
  await plain(CLAUDE);
  const claude = chat('Claude Code');
  await claude.getByText('No instructions or tools from Delamain').waitFor();
  assert.equal(await claude.getByRole('textbox').evaluate((el) => el === document.activeElement), true);
  await say(claude, 'Why does the theme not stick?');
  await claude.locator('.talk-say').filter({ hasText: 'draws every page' }).waitFor();

  await claude.getByRole('button', { name: 'New chat' }).click();
  await pick(AGY);
  const agy = chat('Antigravity');
  await say(agy, 'Where are the notes kept?');
  await agy.locator('.talk-say').filter({ hasText: 'src/store.js' }).waitFor();
  const [a, b] = [await claude.boundingBox(), await agy.boundingBox()];
  assert.ok(a.x + a.width <= b.x, 'neither covers the other');

  const sent = await page.evaluate(async () => (await (await fetch('/pet/threads')).json()).threads);
  assert.deepEqual(
    sent.map((row) => row.plain),
    [true, true],
  );

  await page.route('**/pet/threads', async (route) => {
    await page.waitForResponse('**/pet/options');
    await route.continue();
  });
  await page.reload();
  await claude.getByText('draws every page').waitFor();
  await agy.locator('.talk-say').waitFor();
  assert.deepEqual(errors, []);
});

test('a closed chat goes on as a bubble with its state, and a press opens it again', OPTIONS, async (t) => {
  const { page, errors, plain, chat } = await open(t);
  await plain(CLAUDE);
  const claude = chat('Claude Code');
  await say(claude, 'Run the tests');
  await claude.locator('.talk-ask').waitFor();
  await claude.getByRole('button', { name: /^Close/u }).click();
  await claude.waitFor({ state: 'detached' });
  const bubble = page.locator('.orbit-orb').and(page.getByRole('button', { name: /Run the tests\. Asks you/u }));
  await bubble.click();
  await claude.locator('.talk-log').focus();
  await page.keyboard.press('y');
  await claude.locator('.talk-say').filter({ hasText: 'Every test passes' }).waitFor();
  assert.equal(await page.locator('.pet-panel:not(.plain-chat)').isVisible(), false, 'Delamain stays closed');
  assert.deepEqual(errors, []);
});

test('the plus of Delamain asks the same, and Delamain still sees the page', OPTIONS, async (t) => {
  const { page, plain, pick, menu, errors } = await open(t);
  await plain(/^Delamain/u);
  const panel = page.locator('.pet-panel:not(.plain-chat)');
  await panel.locator('.ck-sees').waitFor();
  await panel.getByRole('button', { name: 'New chat', exact: true }).click();
  assert.deepEqual(await menu.locator('strong').allTextContents(), [
    'Delamain',
    'New feature',
    'Claude Code',
    'Antigravity',
    'In a terminal',
  ]);
  await pick(CLAUDE);
  const box = page.locator('.plain-chat');
  await box.waitFor();
  assert.equal(await box.locator('.ck-sees').count(), 0);
  const [own, other] = [await box.boundingBox(), await panel.boundingBox()];
  assert.ok(own.x + own.width <= other.x, 'it stands beside the open panel');
  assert.deepEqual(errors, []);
});

test('a plain chat makes room when Delamain opens, also while the panel still grows', OPTIONS, async (t) => {
  const { page, plain, chat } = await open(t, { reducedMotion: 'no-preference' });
  await plain(CLAUDE);
  await plain(/^Delamain/u);
  const panel = page.locator('.pet-panel:not(.plain-chat)');
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
  const [own, other] = [await chat('Claude Code').boundingBox(), await panel.boundingBox()];
  assert.ok(own.x + own.width <= other.x, `${own.x + own.width} is not left of ${other.x}`);
});

test('it moves, takes another size, and Escape closes it', OPTIONS, async (t) => {
  const { page, plain, chat } = await open(t);
  await plain(CLAUDE);
  const claude = chat('Claude Code');
  const at = await claude.boundingBox();
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  await drag(at.x + 220, at.y + 12, -300, 40);
  const moved = await claude.boundingBox();
  assert.deepEqual([moved.x, moved.y, moved.width], [at.x - 300, at.y + 40, at.width]);
  await drag(moved.x + 2, moved.y + 300, -60, 0);
  assert.equal((await claude.boundingBox()).width, at.width + 60);
  await claude.getByRole('textbox').press('Escape');
  await claude.waitFor({ state: 'detached' });
});

for (const width of [375, 320]) {
  test(`on a phone of ${width} px the button fits, and a plain chat fills the screen`, OPTIONS, async (t) => {
    const { page, plain, chat, errors } = await open(t, { width, height: 740, hasTouch: true, isMobile: true });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok((await wide()) <= width);
    const first = await page.locator('#chat-new').boundingBox();
    assert.ok(first.x + first.width <= width, 'Chat stays on the screen');
    await plain(CLAUDE);
    const claude = chat('Claude Code');
    assert.equal((await claude.boundingBox()).width, width);
    await say(claude, 'Why does the theme not stick?');
    await claude.locator('.talk-say').waitFor();
    assert.ok((await wide()) <= width);
    await claude.getByRole('button', { name: /^Close/u }).tap();
    await claude.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  });
}
