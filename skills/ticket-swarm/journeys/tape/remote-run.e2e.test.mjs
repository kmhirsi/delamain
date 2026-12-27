import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { playOn, startTape } from './play.mjs';

const RUN = path.join(import.meta.dirname, 'samples', 'remote-run.tape');
const PLAN = 'plan/my2edw7d-2cc8d4';
const FEATURE = 'feature/482';
const WAIT_MS = 30_000;
const SLOW_PAGE_MS = 90_000;

let browser = null;

before(async () => {
  browser = await launchBrowser();
});

after(() => closeBrowser(browser));

const sees = (where, selector, text) =>
  where.locator(selector).filter({ hasText: text }).first().waitFor({ timeout: WAIT_MS });

async function opened(t, options) {
  const tape = await startTape(RUN, options);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const page = await context.newPage();
  t.after(async () => {
    await context.close();
    await tape.close();
  });
  return { tape, page, played: await playOn(page, tape) };
}

function assertAlone({ played, tape }) {
  assert.deepEqual(played.errors, [], 'no error on the page');
  assert.deepEqual(played.left, [], 'no request to another host');
  assert.deepEqual(played.missed(), [], 'no request that the tape has no answer for');
  assert.deepEqual(tape.posted(), [], 'reading the run sends nothing');
}

test(
  'the recorded run of Remote control plays from the questions to the build, with no agent and no network',
  { timeout: 420_000 },
  async (t) => {
    const all = await opened(t);
    const { page, played, tape } = all;
    const at = async (scene, hash) => {
      await played.scene(scene, { live: true });
      await played.open(hash);
    };

    const chapters = ['ask-01', 'ask-11', 'scope', 'drawings', 'agreed', 'build-001', 'build-160'];
    assert.deepEqual(
      tape.scenes.filter((name) => chapters.includes(name)),
      chapters,
    );
    assert.equal(tape.scenes.at(-1), 'build-160');

    await at('ask-01', PLAN);
    await sees(page, 'body', '7 questions left.');

    await at('scope', `${PLAN}?tab=story`);
    await sees(page, 'button', 'Approve UX');

    await at('drawings', `${PLAN}?tab=ui`);
    await sees(page, 'body', 'Remote control, on with a phone connected');
    await page.waitForFunction(() => {
      const shots = [...document.querySelectorAll('img')];
      return shots.length > 0 && shots.every((shot) => shot.complete && shot.naturalWidth > 0);
    });

    await at('agreed', `${PLAN}?tab=code`);
    await sees(page, 'body', '121 changes');
    await at('agreed', `${PLAN}?tab=tickets`);
    await sees(page, 'button', 'Create 24 tickets');

    await at('build-001', FEATURE);
    await sees(page, '#view', '0 of 24');
    await sees(page, '#view', 'One trust set decides who may ask');

    await at('build-100', FEATURE);
    await sees(page, '#view', '13 of 26');
    await page.locator('.ex-card:has(canvas)').first().click();
    await sees(page, '#view', 'The Remote control view: switch, setup');
    await sees(page, '#view', /Ran |Read |Wrote |Edited /u);

    await at('build-160', 'insights/agents?range=7d&scope=repo');
    await sees(page, '#view', 'Orchestrator');
    for await (const view of ['home', 'codebase', 'design', 'ui', 'inbox', 'agents', 'health', 'machines', 'guide']) {
      await at('build-160', view);
    }

    assertAlone(all);
  },
);

test('the demo walks its chapters by itself, and says when a button does nothing', { timeout: 420_000 }, async (t) => {
  const all = await opened(t, { demo: true });
  const { page, tape } = all;
  const app = page.frameLocator('#app');
  const ready = () => page.locator('#app:not([data-loading])').waitFor({ timeout: WAIT_MS });
  const chapter = async (name) => {
    await page.getByRole('button', { name, exact: true }).click();
    await page.locator('#chapters [aria-current]').filter({ hasText: name }).waitFor();
    await ready();
  };

  await page.goto(tape.url);
  await ready();
  await sees(app, 'body', '7 questions left.');
  for await (const [name, text] of [
    ['Scope', 'Scope is approved.'],
    ['UX', 'Approve UX'],
    ['Tickets', 'Create 24 tickets'],
    ['Build', '0 of 24'],
    ['Cost', 'Orchestrator'],
    ['Pull request', 'check (ubuntu-latest)'],
    ['Review', 'Nobody else gets in'],
    ['Merged', 'Shipped'],
  ]) {
    await chapter(name);
    await sees(app, 'body', text);
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 1);
  }

  await chapter('Build');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => Number(document.querySelector('#at').value) >= 3);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  assertAlone(all);

  await app.locator('summary[title="Pause"]').click();
  await app.getByText('Pause now').click();
  await sees(page, '#says[data-note]', 'This is a recording');
  assert.equal(await app.locator('.toast[data-tone="red"]:visible').count(), 0);
});

test(
  'the green buttons of the app move the demo forward, from a question to the build',
  { timeout: 420_000 },
  async (t) => {
    const all = await opened(t, { demo: true });
    const { page, tape } = all;
    const app = page.frameLocator('#app');
    const now = (name) =>
      page.locator('#chapters [aria-current]').filter({ hasText: name }).waitFor({ timeout: WAIT_MS });
    const press = (name, timeout = WAIT_MS) => app.getByRole('button', { name }).first().click({ timeout });

    await page.goto(tape.url);
    await sees(app, 'body', '7 questions left.');
    await app.locator('[data-accept]').first().click();
    await sees(app, 'body', '5 questions left.');

    await page.getByRole('button', { name: 'UX', exact: true }).click();
    await press('Approve UX');
    await now('UI');
    await press('Approve 3 drawings');
    await now('Architecture');
    await page.getByRole('button', { name: 'Tickets', exact: true }).click();
    await press('Create 24 tickets', SLOW_PAGE_MS);
    await now('Build');
    await sees(app, 'body', '0 of 24');
    assertAlone(all);
  },
);

test('the staged ending goes from the green checks over the demo to the merge', { timeout: 420_000 }, async (t) => {
  const all = await opened(t, { demo: true });
  const { page, tape } = all;
  const app = page.frameLocator('#app');
  const merge = async () => {
    await app.getByRole('button', { name: 'Merge', exact: true }).first().click();
    await app.locator('dialog[open]').getByRole('button', { name: 'Merge', exact: true }).click();
    await page.locator('#chapters [aria-current]').filter({ hasText: 'Merged' }).waitFor({ timeout: WAIT_MS });
    await sees(app, '#view', 'Remote control: use all of Delamain');
  };

  await page.goto(tape.url);
  await sees(app, 'body', '7 questions left.');
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await sees(page, '#says', 'Staged from here');
  await page.getByRole('button', { name: 'Play' }).click();
  await app.getByRole('link', { name: 'Look at the demo' }).waitFor({ timeout: WAIT_MS });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await sees(app, 'body', 'The contract was respected');
  await app.getByRole('link', { name: 'Look at the demo' }).click();
  await page.waitForFunction(() => {
    const video = document.querySelector('#app').contentDocument.querySelector('video');
    return video && !video.error && video.currentTime > 0.6;
  });
  await merge();

  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await sees(app, 'body', '6 of 6 work');
  await app.locator('.ex-side a').filter({ hasText: 'Use Delamain from the phone' }).click();
  await app.locator('.ex-swipe[data-pair]').waitFor();
  await merge();
  assertAlone(all);
});

test('Accept stays in sight on a low laptop screen, also under a long question', { timeout: 120_000 }, async (t) => {
  const { page, played } = await opened(t);
  await page.setViewportSize({ width: 1240, height: 700 });
  await played.scene('ask-02', { live: true });
  await played.open(PLAN);
  await sees(page, 'body', '5 questions left.');
  const accept = page.locator('[data-accept]').first();
  await accept.waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-accept]');
    const { x, y, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
});
