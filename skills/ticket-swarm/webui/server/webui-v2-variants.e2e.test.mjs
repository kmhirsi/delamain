import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { places as dirs } from '../../fixtures/plan-session.mjs';
import { MAP } from '../v2/views/design/design-map.fixture.mjs';
import { startServer } from './webui-server.mjs';

const STAMP = 'b044e0231234567';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const WEEK = 6 * 24 * 60 * 60 * 1000;

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await closeBrowser(browser);
});

const mapOf = (scheme, stories) => ({
  ...MAP,
  stories,
  places: MAP.places.map((one) => Object.assign(structuredClone(one), { controls: 0, gaps: [], spots: [] })),
  target: 'web-pc',
  scheme,
});
const broke = (story, id, retried) =>
  story.id === id
    ? {
        ...story,
        retried,
        steps: story.steps.map((step, n) => ({
          ...step,
          state: n === 0 ? 'walked' : n === 1 ? 'failed' : 'unreached',
          why:
            n === 1 ? 'locator.scrollIntoViewIfNeeded: Element is not attached to the DOM | Call log: | waiting' : null,
        })),
      }
    : story;
const cannot = (story, id) =>
  story.id === id
    ? {
        ...story,
        steps: story.steps.map((step, n) => ({
          ...step,
          state: n === 0 ? 'walked' : n === 1 ? 'diverged' : 'unreached',
          why: n === 1 ? '.cb-finding is in the page and hidden by .cb-findings at (max-width: 899px).' : null,
          diverged:
            n === 1
              ? {
                  kind: 'hidden',
                  label: null,
                  selector: '.cb-finding',
                  by: '.cb-findings',
                  media: '(max-width: 899px)',
                }
              : null,
          behind: n > 1 ? story.steps[1].id : null,
        })),
      }
    : story;
const walked = (story, place) =>
  place ? { ...story, steps: story.steps.map((step) => ({ ...step, place, state: 'walked' })) } : story;

function seed(root, { late = [], light = {}, broken = null, diverged = null } = {}) {
  const dir = path.join(root, '.claude', 'journeys');
  for (const one of MAP.places) {
    mkdirSync(path.join(dir, path.dirname(one.shot)), { recursive: true });
    writeFileSync(path.join(dir, one.shot), PNG);
  }
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Journeys</title>');
  writeFileSync(
    path.join(dir, 'map.json'),
    JSON.stringify({
      kinds: [{ id: 'web-pc', name: 'PC web', target: true }],
      schemes: ['dark', 'light'],
      maps: {
        'web-pc-dark': mapOf(
          'dark',
          MAP.stories.map((story) => cannot(broken ? broke(story, broken.story, broken.retried) : story, diverged)),
        ),
        'web-pc-light': mapOf(
          'light',
          MAP.stories.map((story) =>
            broken ? broke(story, broken.story, broken.retried) : walked(story, light[story.id]),
          ),
        ),
      },
    }),
  );
  const old = new Date(Date.now() - WEEK);
  for (const [folder, scheme] of [
    ['', 'dark'],
    ['variants/web-pc-light', 'light'],
  ]) {
    for (const story of MAP.stories) {
      const file = path.join(dir, folder, story.id, 'journey.json');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, '{}');
      if (scheme === 'light' && late.includes(story.id)) utimesSync(file, old, old);
    }
  }
  const stories = Object.fromEntries(
    MAP.stories.map((story) => [
      story.id,
      { commit: STAMP, at: new Date().toISOString(), places: [...new Set(story.steps.map((s) => s.place))] },
    ]),
  );
  writeFileSync(
    path.join(dir, 'capture.json'),
    JSON.stringify({ version: 1, commit: STAMP, at: new Date().toISOString(), places: {}, stories }),
  );
}

async function serve(t, name, options) {
  const { root, home } = dirs(t, name);
  seed(root, options);
  const spawned = [];
  const spawn = (command, args) => {
    const child = Object.assign(new EventEmitter(), { unref() {} });
    spawned.push({ command, args, child });
    return child;
  };
  const server = await startServer({
    root,
    port: 0,
    home,
    exec: async () => ({ code: 0, out: '' }),
    spawn,
    journeysGit: (...args) => {
      if (args[0] === 'rev-parse') return `${STAMP}\n`;
      if (args[0] === 'log') return '';
      throw new Error(`unexpected git ${args.join(' ')}`);
    },
    journeysOwn: true,
  });
  t.after(async () => {
    for (const one of spawned) one.child.emit('exit', 0);
    await server.close();
  });
  await server.loaded?.();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { server, page, spawned, errors };
}

async function openStories(page) {
  await page.locator('.kit-pick > summary').click();
  await page.locator('.kit-list details[data-flag] > summary').click();
}

const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();

test('a story captured on another day in one variant is flagged, and the banner re-captures it in every variant', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'variants-late', { late: ['loop'] });
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-strip').getByRole('button', { name: 'Details' }).click();
  const banner = page.locator('.dz-more [data-part="variants"]');
  await banner.waitFor();
  assert.match(await text(banner), /^1 story was not captured the same way in every variant\./);
  assert.match(await text(banner), /PC dark from \d+ \w+, PC light from \d+ \w+/u);
  await openStories(page);
  const marked = page.locator('.dz-story small[data-state="variants"]');
  assert.equal(await text(marked), 'Variants captured apart');
  assert.equal(await marked.count(), 1);
  assert.equal(await page.locator('.seg button[data-gap]').count(), 1);
  await banner.getByRole('button', { name: 'Re-capture the 1 story' }).click();
  await page.locator('.dz-age[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['loop']);
  assert.equal(await page.locator('.dz-more').count(), 0);
  assert.deepEqual(errors, []);
});

test('the side of a flagged story offers its own re-capture', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'variants-side', { late: ['peek'] });
  await page.goto(`${server.url}#design/peek`);
  const side = page.locator('.dz-side .dz-variants');
  await side.waitFor();
  await side.getByRole('button', { name: 'Re-capture this story in every variant' }).click();
  await page.locator('.dz-age[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['peek']);
  assert.deepEqual(errors, []);
});

test('other paths in the two schemes of a capture made together are shown, with no re-capture to offer', async (t) => {
  const { server, page, errors } = await serve(t, 'variants-paths', { light: { loop: 'plan' } });
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-strip').getByRole('button', { name: 'Details' }).click();
  const banner = page.locator('.dz-more [data-part="variants"]');
  await banner.waitFor();
  assert.match(await text(banner), /^1 story cannot be walked as written\./);
  assert.match(await text(banner), /the story or the app needs a change/);
  assert.equal(await banner.getByRole('button', { name: /Re-capture/ }).count(), 0);
  assert.equal(await banner.getByRole('button', { name: 'Ask Delamain to fix them' }).count(), 1);
  await openStories(page);
  assert.equal(await text(page.locator('.dz-story small[data-state="variants"]')), 'Needs a change to be walked');
  assert.deepEqual(errors, []);
});

test('a capture whose variants agree has no warning', async (t) => {
  const { server, page, errors } = await serve(t, 'variants-ok');
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-place').first().waitFor();
  assert.equal(await page.locator('.dz-strip').count(), 0);
  assert.equal(await page.locator('.seg button[data-gap]').count(), 0);
  assert.deepEqual(errors, []);
});

test('a step that fails again on the second try is a link in the menu of stories, and the details write the story and the error in the chat, not sent', async (t) => {
  const { server, page, errors } = await serve(t, 'variants-failed', { broken: { story: 'loop', retried: true } });
  const sent = [];
  await page.route('**/pet/send', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-strip').getByRole('button', { name: 'Details' }).click();
  const banner = page.locator('.dz-more [data-part="variants"]');
  await banner.waitFor();
  assert.match(await text(banner), /^1 story cannot be walked as written\./);
  assert.match(
    await text(banner),
    /step \w+ fails in PC dark and PC light even on a second try: locator\.scrollIntoViewIfNeeded/,
  );
  assert.equal(await banner.getByRole('button', { name: /Re-capture/ }).count(), 0);
  await openStories(page);
  assert.match(await text(page.locator('.dz-lacks a')), /^\d+ steps? not walked$/);
  await banner.getByRole('button', { name: 'Ask Delamain to fix them' }).click();
  const input = page.locator('.talk-input:visible').last();
  await input.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.talk-input')].some((el) => el.value.length > 0));
  const written = await input.inputValue();
  assert.match(written, /journeys\/stories\/loop\.mjs/);
  assert.match(written, /Element is not attached to the DOM/);
  assert.equal(sent.length, 0);
  assert.deepEqual(errors, []);
});

test('a step that failed in a capture without a second try is one to walk again', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'variants-flaky', {
    broken: { story: 'loop', retried: false },
  });
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-strip').getByRole('button', { name: 'Details' }).click();
  const banner = page.locator('.dz-more [data-part="variants"]');
  await banner.waitFor();
  assert.match(await text(banner), /step \w+ failed in PC dark and PC light/);
  assert.equal(await banner.getByRole('button', { name: 'Ask Delamain to fix them' }).count(), 0);
  await banner.getByRole('button', { name: 'Re-capture the 1 story' }).click();
  await page.locator('.dz-age[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['loop']);
  assert.deepEqual(errors, []);
});

test('a step the screen cannot do is a difference in the app: the banner opens the new feature with the prompt written', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'diverged', { diverged: 'loop' });
  await page.goto(`${server.url}#design`);
  await page.locator('.dz-strip').getByRole('button', { name: 'Details' }).click();
  const banner = page.locator('.dz-more [data-part="diverged"]');
  await banner.waitFor();
  assert.match(await text(banner), /^PC web cannot do 1 thing that the first screen can\./);
  assert.match(await text(banner), /hidden/);
  assert.equal(await banner.getByRole('button', { name: /Re-capture/ }).count(), 0);
  await openStories(page);
  const marked = page.locator('.dz-story small[data-state="diverged"]');
  assert.equal(await text(marked), '1 not reachable on PC web');
  assert.match(await text(page.locator('.dz-lacks')), /1 thing PC web cannot do/);
  assert.equal(await page.locator('.dz-lacks a').count(), 0, 'it is not counted as a step not walked');
  await banner.getByRole('link', { name: 'Plan the fix of 1 thing' }).click();
  await page.waitForURL(/#plan\?/);
  const query = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.match(query.get('ask'), /^Make what PC web cannot reach reachable, or record why it cannot\./);
  assert.match(query.get('issues'), /\.cb-finding/);
  assert.match(query.get('issues'), /hidden by \.cb-findings at \(max-width: 899px\)/);
  assert.equal(spawned.length, 0, 'nothing runs until the person sends the idea');
  assert.deepEqual(errors, []);
});

test('the side of the step a screen cannot do says why and plans its fix; a step behind it is not a failure', async (t) => {
  const { server, page, errors } = await serve(t, 'diverged-side', { diverged: 'loop' });
  await page.goto(`${server.url}#design/loop?step=idea`);
  const side = page.locator('.dz-side');
  await side.locator('.dz-state[data-state="diverged"]').waitFor();
  assert.match(await text(side.locator('.dz-state[data-state="diverged"]')), /^PC web cannot do this: /);
  assert.equal(await side.getByRole('link', { name: 'Plan the fix of this' }).count(), 1);
  await page.goto(`${server.url}#design/loop?step=grill`);
  const behind = page.locator('.dz-side .dz-state[data-state="none"]');
  await behind.waitFor();
  assert.match(await text(behind), /it comes after a step PC web cannot do\./);
  assert.deepEqual(errors, []);
});
