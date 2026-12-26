import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { playOn, startTape } from './play.mjs';

const RUN = path.join(import.meta.dirname, 'samples', 'remote-run.tape');
const PLAN = 'plan/my2edw7d-2cc8d4';
const FEATURE = 'feature/482';

let browser = null;

before(async () => {
  browser = await launchBrowser();
});

after(() => closeBrowser(browser));

test(
  'the recorded run of Remote control plays from the plan to the paused run, with no agent and no network',
  { timeout: 420_000 },
  async (t) => {
    const tape = await startTape(RUN);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const page = await context.newPage();
    t.after(async () => {
      await context.close();
      await tape.close();
    });
    const played = await playOn(page, tape);
    const sees = (selector, text) =>
      page.locator(selector).filter({ hasText: text }).first().waitFor({ timeout: 30_000 });
    const at = async (scene, hash) => {
      await played.scene(scene, { live: true });
      await played.open(hash);
    };

    assert.deepEqual(tape.scenes, [
      'plan-questions',
      'plan-drafted',
      'plan-impact',
      'plan-ready',
      'created',
      'execution-first-agents',
      'execution-049',
      'execution-091',
    ]);

    await at('plan-questions', PLAN);
    await sees('body', '7 questions left.');

    await at('plan-drafted', PLAN);
    await sees('.pf-step', 'UX is next.');
    await sees('body', 'Tier 3 · $8.38');

    await at('plan-impact', `${PLAN}?tab=code`);
    await sees('body', '120 changes');
    await sees('button', 'Back to UX');
    await at('plan-impact', `${PLAN}?tab=story`);
    await sees('body', '33 changes');
    await sees('button', 'Approve UX');

    await at('plan-ready', `${PLAN}?tab=ui`);
    await sees('body', 'Remote control, on with a phone connected');
    await page.waitForFunction(() => {
      const shots = [...document.querySelectorAll('img')];
      return shots.length > 0 && shots.every((shot) => shot.complete && shot.naturalWidth > 0);
    });

    await at('created', 'map');
    await sees('#view', '0 of 24');
    await at('created', FEATURE);
    await sees('#view', 'One trust set decides who may ask');

    await at('execution-first-agents', 'map');
    await sees('#view', '0 of 24');

    await at('execution-049', FEATURE);
    await sees('#view', '14 of 27');
    await sees('#view', 'The Remote control view: switch, setup');
    await sees('#view', 'Round 6');

    await at('execution-091', 'map');
    await sees('#view', '15 of 28');
    await at('execution-091', FEATURE);
    await sees('#view', 'Paused');
    await sees('button', 'Resume');

    assert.deepEqual(played.errors, [], 'no error on the page');
    assert.deepEqual(played.left, [], 'no request to another host');
    assert.deepEqual(played.missed(), [], 'no request that the tape has no answer for');
    assert.deepEqual(tape.posted(), [], 'reading the run sends nothing');
  },
);
