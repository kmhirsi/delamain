import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { FEATURE, SESSION } from '../demo.mjs';
import { playOn, startTape } from './play.mjs';
import { SAMPLE } from './sample.mjs';

let browser = null;

before(async () => {
  browser = await launchBrowser();
});

after(() => closeBrowser(browser));

async function onTape(t) {
  const tape = await startTape(SAMPLE);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const page = await context.newPage();
  t.after(async () => {
    await context.close();
    await tape.close();
  });
  const played = await playOn(page, tape);
  const go = (hash) =>
    page.evaluate((to) => {
      location.hash = to;
    }, hash);
  const sees = (selector, text) =>
    page.locator(selector).filter({ hasText: text }).first().waitFor({ timeout: 15_000 });
  const clean = () => {
    assert.deepEqual(played.errors, [], 'no error on the page');
    assert.deepEqual(played.left, [], 'no request to another host');
    assert.deepEqual(played.missed(), [], 'no request that the tape has no answer for');
  };
  return { tape, page, played, go, sees, clean };
}

test(
  'the sample plays from the questions of a plan to the demo of the built feature',
  { timeout: 180_000 },
  async (t) => {
    const { tape, page, played, go, sees, clean } = await onTape(t);
    assert.deepEqual(tape.scenes, ['asking', 'running', 'ready']);

    await played.open(`plan/${SESSION}`);
    await sees('.question', 'Which theme does a new user get?');
    await sees('.question', 'Where does the owner switch the theme?');
    const answered = page.waitForResponse((response) => response.request().method() === 'POST');
    await page.locator('[data-accept]').first().click();
    assert.equal((await answered).status(), 200);
    const [sent] = tape.posted();
    assert.equal(sent.path, '/plan/answer');
    assert.equal(sent.scene, 'asking');
    assert.equal(sent.body.id, SESSION);

    await played.scene('running');
    await go('map');
    await sees('#view', 'Dark mode');
    await sees('#view', '0 of 3');
    await go(`feature/${FEATURE}`);
    await sees('#view', 'Theme colours as tokens');
    await sees('#view', 'Editing theme.js');
    const age = await page.locator('#view').innerText();
    assert.match(age, /\b\dm\b/u, 'the ages are those of the scene, whatever the day of the test');

    await played.scene('ready');
    await sees('#view', 'Dark mode');
    await go(`feature/${FEATURE}?lens=demo`);
    await sees('#view', 'The owner picks the dark theme in Settings');
    await page.waitForFunction(() => {
      const shots = [...document.querySelectorAll('#view img')];
      return shots.length >= 2 && shots.every((shot) => shot.complete && shot.naturalWidth > 0);
    });
    await sees('button', 'Merge');
    clean();
  },
);

test('a page that stays open follows the tape to the next scene', { timeout: 120_000 }, async (t) => {
  const { page, played, sees, clean } = await onTape(t);
  await played.open('map');
  assert.equal(await page.getByText('0 of 3').count(), 0);
  await played.scene('running', { live: true });
  await sees('#view', '0 of 3');
  await played.scene('ready', { live: true });
  await sees('#view', 'Waits for you');
  clean();
});
