import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { chatAgent, planWalk } from '../../fixtures/plan-walk.mjs';

const OPTIONS = { timeout: 120e3, skip: await skipReason() };
const FILE = 'src/app.js';
const place = (asked) => ['go', { view: 'codebase', about: FILE, asked }, 'ok'];
const replies = [
  {
    hears: /uses/u,
    calls: [['look', { view: 'codebase', about: 'app.js' }, 'x'.repeat(400)], place(false)],
    says: 'Nothing else uses it.',
  },
  { hears: /show me/iu, calls: [place(true)], says: 'There it is.' },
  { hears: /lost/iu, calls: [['go', { view: 'codebase', about: 'gone.js', asked: true }, 'none']], says: 'Not there.' },
];

let browser = null;
after(() => closeBrowser(browser));

async function open(t, viewport = { width: 1440, height: 900 }) {
  const walk = await planWalk({ chat: chatAgent({ replies }) });
  t.after(walk.close);
  await (await fetch(`${walk.url}/codebase`)).arrayBuffer();
  browser ??= await launchBrowser();
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${walk.url}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.locator('.pet-orb').first().click();
  const say = async (text) => {
    const field = page.locator('.pet-panel .ck-input');
    await field.fill(text);
    await field.press('Enter');
  };
  return { ...walk, page, errors, say };
}

const inside = (inner, outer) =>
  inner.x >= outer.x - 2 &&
  inner.y >= outer.y - 2 &&
  inner.x + inner.width <= outer.x + outer.width + 2 &&
  inner.y + inner.height <= outer.y + outer.height + 2;

test('the chat looks a file up, offers its place, and moves there when asked', OPTIONS, async (t) => {
  const { page, errors, say } = await open(t);
  await say('What uses app.js?');
  const card = page.getByRole('group', { name: 'A place: app.js' });
  await card.waitFor();
  const row = page.locator('.ck-step[data-kind="look"]');
  assert.match(await row.textContent(), /Looked.*at app\.js Architecture.*about 100 tokens/su);
  assert.match(page.url(), /#health$/u, 'a place the owner did not ask for moves nothing');

  await card.getByRole('button', { name: 'Show app.js' }).click();
  const pill = page.locator('.arrival');
  await pill.waitFor();
  assert.match(page.url(), /#codebase.*file=src\/app\.js$/u);
  const ring = page.locator('.arrival-ring');
  await ring.waitFor();
  const [box, canvas] = [await ring.boundingBox(), await page.locator('#view canvas').first().boundingBox()];
  assert.ok(box.width > 8 && inside(box, canvas), JSON.stringify({ box, canvas }));
  const said = page.locator('.pet-panel').getByText('Nothing else uses it.');
  assert.ok(await said.isVisible(), 'the chat goes along to the other view');
  await pill.getByRole('button', { name: 'Back to Health' }).click();
  await page.waitForURL(/#health$/u);
  assert.ok(await said.isVisible(), 'and comes back');
  assert.equal(await pill.count(), 0);

  await say('Show me');
  await page.waitForURL(/#codebase.*file=src\/app\.js$/u);
  await page.getByText('Delamain opened app.js').waitFor();
  await page.goto(page.url().replace(/#.*/u, '#agents'));
  await page.reload();
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.waitForTimeout(1500);
  assert.match(page.url(), /#agents$/u, 'a reload does not move the page again');
  assert.deepEqual(errors, []);
});

test('a place that is not there moves nothing, and says so', OPTIONS, async (t) => {
  const { page, say } = await open(t);
  await say('I am lost');
  await page.getByText('Not found on the page: gone.js').waitFor();
  assert.match(page.url(), /#health$/u);
});

test('on a phone the chat steps aside, and the way back fits', OPTIONS, async (t) => {
  const { page, say } = await open(t, { width: 360, height: 740 });
  await say('Show me');
  const pill = page.locator('.arrival');
  await pill.waitFor();
  await page.locator('.pet-panel').waitFor({ state: 'hidden' });
  const box = await pill.boundingBox();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('.arrival-ring').count(), 0, 'no ring over the box that covers the map');
  assert.ok(box.x >= 0 && box.x + box.width <= 360, JSON.stringify(box));
});
