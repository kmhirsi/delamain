import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { places as dirs } from '../../fixtures/plan-session.mjs';
import { MAP } from '../v2/views/design/design-map.fixture.mjs';
import { revise, scopeHash } from '../plan/webui-revisions.mjs';
import { startServer } from './webui-server.mjs';

const V2 = 'skills/ticket-swarm/webui/v2/';
const STAMP = 'b044e0231234567';
const AT = '2026-12-13T12:00:00.000Z';
const FOLDERS = {
  map: [`${V2}views/home/`],
  plan: [`${V2}views/plan/`],
  session: [`${V2}views/plan/`],
  ticket: [`${V2}views/ticket/`],
};
const GLANCE = {
  id: 'glance',
  story: 'Glance at the map',
  about: 'What runs now.',
  category: 'around',
  screen: 'desktop',
  steps: [
    {
      id: 'look',
      action: 'does look',
      caption: 'The look caption.',
      shot: 'look.png',
      place: 'map',
      hops: [],
      here: [],
    },
  ],
};
const STORIES = [...MAP.stories, GLANCE];
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await closeBrowser(browser);
});

function seedCapture(root, { stamped = true, mobile = false } = {}) {
  const dir = path.join(root, '.claude', 'journeys');
  for (const one of MAP.places) {
    mkdirSync(path.join(dir, path.dirname(one.shot)), { recursive: true });
    writeFileSync(path.join(dir, one.shot), PNG);
  }
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Journeys</title>');
  const map = {
    ...MAP,
    stories: STORIES,
    places: MAP.places.map((one) => Object.assign(structuredClone(one), { controls: 0, gaps: [], spots: [] })),
    target: 'desktop',
    scheme: 'dark',
  };
  writeFileSync(
    path.join(dir, 'map.json'),
    JSON.stringify({
      kinds: [
        { id: 'desktop', name: 'Desktop app', target: true },
        ...(mobile ? [{ id: 'web-mobile', name: 'Mobile web', target: true }] : []),
      ],
      schemes: ['dark'],
      maps: {
        'desktop-dark': map,
        ...(mobile
          ? {
              'web-mobile-dark': {
                ...structuredClone(map),
                places: map.places.filter((one) => one.id !== 'ticket'),
                edges: map.edges.filter((edge) => edge.from !== 'ticket' && edge.to !== 'ticket'),
              },
            }
          : {}),
      },
    }),
  );
  if (stamped) {
    const stories = Object.fromEntries(
      STORIES.map((story) => [
        story.id,
        { commit: STAMP, at: AT, places: [...new Set(story.steps.map((s) => s.place))] },
      ]),
    );
    writeFileSync(
      path.join(dir, 'capture.json'),
      JSON.stringify({ version: 1, commit: STAMP, at: AT, places: FOLDERS, stories }),
    );
  }
}

function fakeGit(world) {
  return (...args) => {
    if (args[0] === 'rev-parse') return `${world.head}\n`;
    if (args[0] === 'log') {
      return world.log.map(([sha, subject, files]) => `\u0001${sha}\u0002${subject}\n\n${files.join('\n')}\n`).join('');
    }
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
}
const commit = (n, folder) => [
  `${String(n).padStart(4, '0')}abcdef${n}`,
  `Change ${n} of ${folder}`,
  [`${V2}${folder}file${n}.mjs`],
];
const STALE_LOG = [
  ...Array.from({ length: 9 }, (_, n) => commit(n + 1, 'views/plan/')),
  ...Array.from({ length: 2 }, (_, n) => commit(n + 20, 'views/home/')),
  ...Array.from({ length: 2 }, (_, n) => commit(n + 30, 'docs/')),
];

function fakeSpawn() {
  const spawned = [];
  const spawn = (command, args) => {
    const child = Object.assign(new EventEmitter(), { unref() {} });
    spawned.push({ command, args, child });
    return child;
  };
  return { spawn, spawned };
}

async function serve(t, name, { stamped = true, log = STALE_LOG, mobile = false } = {}) {
  const { root, home } = dirs(t, name);
  seedCapture(root, { stamped, mobile });
  const world = { head: 'ea5dcdb1ffffffff', log };
  const { spawn, spawned } = fakeSpawn();
  const server = await startServer({
    root,
    port: 0,
    home,
    exec: async () => ({ code: 0, out: '' }),
    spawn,
    journeysGit: fakeGit(world),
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
  return { root, home, world, spawned, server, page, errors };
}

const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();

test('a stale capture: one loud line, the places behind Details, marks after Show them, and a close that holds for that HEAD', async (t) => {
  const { world, server, page, errors } = await serve(t, 'fresh-stale');
  await page.goto(`${server.url}#design`);
  const strip = page.locator('.dz-strip');
  await strip.waitFor();
  assert.equal(await strip.getAttribute('data-tone'), 'amber');
  assert.equal(await text(strip.locator('.dz-said')), 'Out of date: 3 of 4 places changed since 13 Dec');
  assert.equal(await page.locator('.dz-more').count(), 0);
  await strip.getByRole('button', { name: 'Details' }).click();
  const more = page.locator('.dz-more');
  assert.match(
    await text(more),
    /^This map may be out of date\. 13 commits landed since it was captured at b044e023, and 3 of its places changed\. Their shots show the app as it was on 13 Dec\. Capture the screens again to update them \(a few minutes\)\./,
  );
  assert.deepEqual(await page.locator('.dz-fresh-list li').evaluateAll((rows) => rows.map((row) => row.textContent)), [
    'Plan9 commits · 9 files',
    'Plan session9 commits · 9 files',
    'Map2 commits · 2 files',
  ]);
  assert.equal(await page.locator('.dz-place[data-stale]').count(), 3);
  assert.equal(await page.locator('.dz-place[data-id="ticket"]').getAttribute('data-stale'), null);
  assert.equal(await page.locator('.dz-stage[data-marked]').count(), 0);
  await strip.getByRole('button', { name: 'Show them' }).click();
  await page.locator('.dz-stage[data-marked]').waitFor();
  assert.equal(await text(page.locator('.dz-place[data-id="plan"] .dz-badge')), '9 commits since capture');
  assert.equal(await text(page.locator('.dz-place[data-id="map"] .dz-badge')), '2 commits since capture');
  await strip.getByRole('button', { name: 'Unmark them' }).click();
  assert.equal(await page.locator('.dz-stage[data-marked]').count(), 0);
  await page.locator('summary[aria-label="Capture"]').click();
  assert.match(await text(page.locator('.dz-head .dz-age')), /^Captured \d+ days? ago at b044e023 · 13 commits since$/);
  await strip.getByRole('button', { name: 'Hide until something changes' }).click();
  await strip.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.dz-place').first().waitFor();
  assert.equal(await page.locator('.dz-strip').count(), 0);
  world.head = 'f00dfeed12345678';
  world.log = [commit(40, 'views/plan/'), ...STALE_LOG];
  await page.reload();
  await page.locator('.dz-strip').waitFor();
  assert.deepEqual(errors, []);
});

test('the box of a stale place lists its commits and files, and Re-capture takes its stories again', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'fresh-side');
  await page.goto(`${server.url}#design?place=plan`);
  const fold = page.locator('.dz-side [data-part="fresh"]');
  await fold.waitFor();
  assert.equal(await text(fold.locator('> summary')), 'Changed since capture 9 commits');
  await fold.locator('> summary').click();
  const side = fold.locator('.dz-fresh');
  assert.equal(
    await text(side.locator('p')),
    'This shot is from 13 Dec at b044e023. Since then these commits changed views/plan/:',
  );
  const rows = await side
    .locator('ul')
    .first()
    .locator('li')
    .evaluateAll((all) => all.map((row) => row.textContent));
  assert.equal(rows.length, 7);
  assert.equal(rows[0], '0001abcdChange 1 of views/plan/');
  assert.equal(rows[6], 'and 3 more');
  assert.match(await text(side.locator('summary')), /^9 files: file1\.mjs, file2\.mjs, file3\.mjs…$/);
  await side.getByRole('button', { name: 'Re-capture its 1 story' }).click();
  await page.locator('.dz-strip[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['loop']);
  assert.equal(await text(side.locator('button')), 'Re-capturing…');
  assert.equal(await page.locator('[data-act="run-journeys"]').textContent(), 'Capturing again…');
  assert.deepEqual(errors, []);
});

test('a capture from before the stamps is of unknown age, and asks for one full run', async (t) => {
  const { server, page, spawned, errors } = await serve(t, 'fresh-unknown', { stamped: false });
  await page.goto(`${server.url}#design`);
  const strip = page.locator('.dz-strip');
  await strip.waitFor();
  assert.equal(await text(strip.locator('.dz-said')), 'Out of date: the age of this capture is unknown');
  await strip.getByRole('button', { name: 'Details' }).click();
  assert.equal(
    await text(page.locator('.dz-more')),
    'This map may be out of date. It was captured before captures were stamped, so the Design view cannot tell ' +
      'which places changed since. Capture the screens once to update every story (a few minutes).',
  );
  assert.equal(await strip.getByRole('button', { name: /^Show/ }).count(), 0);
  assert.equal(await page.locator('.dz-place[data-stale]').count(), 0);
  await strip.getByRole('button', { name: 'Capture again' }).click();
  await page.locator('.dz-strip[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), []);
  assert.equal(await text(page.locator('.dz-strip .dz-age')), 'Capturing every story…');
  assert.equal(await page.locator('.dz-more').count(), 0);
  assert.deepEqual(errors, []);
});

test('while a re-capture after a landing runs, the line says how far it got and the places it redoes are blue', async (t) => {
  const { root, server, page, errors } = await serve(t, 'fresh-running');
  writeFileSync(
    path.join(root, '.claude', 'journeys.running.json'),
    JSON.stringify({ pid: process.pid, stories: ['glance'], since: new Date().toISOString(), parent: 400 }),
  );
  writeFileSync(path.join(root, '.claude', 'journeys.out'), 'desktop-dark: Glance at the map\n');
  await page.goto(`${server.url}#design`);
  const age = page.locator('.dz-age[data-state="running"]');
  await age.waitFor();
  assert.equal(await text(age), 'Re-capturing 1 story after #400 landed… 1 of 1 · Glance at the map');
  const start = page.locator('[data-act="run-journeys"]');
  assert.equal(await start.textContent(), 'Capturing again…');
  assert.equal(await start.isDisabled(), true);
  assert.equal(await page.locator('.dz-strip').getAttribute('data-tone'), 'blue');
  assert.equal(await page.locator('.dz-place[data-id="map"]').getAttribute('data-stale'), 'running');
  assert.equal(await text(page.locator('.dz-place[data-id="map"] .dz-badge')), 'Re-capturing…');
  assert.equal(await page.locator('.dz-place[data-id="plan"]').getAttribute('data-stale'), '');
  assert.equal(await text(page.locator('.dz-place[data-id="plan"] .dz-badge')), '9 commits since capture');
  assert.deepEqual(errors, []);
});

test('a fresh capture says so in the Capture menu, with no line and no marks', async (t) => {
  const { server, page, errors } = await serve(t, 'fresh-fresh', { log: STALE_LOG.slice(-2) });
  await page.goto(`${server.url}#design`);
  await page.locator('summary[aria-label="Capture"]').click();
  const age = page.locator('.dz-age[data-state="fresh"]');
  await age.waitFor();
  assert.match(await text(age), /^Captured \d+ days? ago at b044e023 · up to date$/);
  assert.equal(await page.locator('.dz-strip').count(), 0);
  assert.equal(await page.locator('.dz-place[data-stale]').count(), 0);
  assert.equal(await page.locator('[data-act="run-journeys"]').textContent(), 'Capture the screens');
  assert.deepEqual(errors, []);
});

test('the map has the whole width: stories open from the head, and only what is picked has a box', async (t) => {
  const { server, page, errors } = await serve(t, 'fresh-menus', { log: STALE_LOG.slice(-2), mobile: true });
  await page.goto(`${server.url}#design`);
  const stage = page.locator('.dz-stage');
  await stage.waitFor();
  assert.equal(
    await stage.evaluate((el) => el.clientWidth),
    await page.locator('.design').evaluate((el) => el.clientWidth),
  );
  assert.equal(await page.locator('.dz-side').isVisible(), false);
  assert.equal(await page.locator('.dz-dock').isVisible(), false);
  const pick = page.locator('.kit-pick > summary');
  await pick.click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.kit-pick[open]').count(), 0);
  await pick.click();
  await page.locator('summary[aria-label="What the map shows"]').click();
  assert.equal(await page.locator('details.menu[open]').count(), 1, 'one menu at a time');
  await page.getByRole('switch', { name: 'Bars of every view' }).check();
  await page.waitForURL(/shell=on/);
  await page.locator('.dz-stage:not([data-noshell])').waitFor();
  await page.getByRole('switch', { name: 'Bars of every view' }).uncheck();
  await page.locator('.dz-stage[data-noshell]').waitFor();
  await pick.click();
  await page.locator('.kit-find').fill('glance');
  await page.locator('.dz-story').click();
  await page.waitForURL(/#design\/glance/);
  assert.equal(await page.locator('.kit-pick[open]').count(), 0);
  await page.locator('.kit-picked', { hasText: 'Glance at the map' }).waitFor();
  assert.equal(await page.locator('.dz-side').isVisible(), true);
  assert.equal(await page.locator('.dz-dock').isVisible(), true);
  await page.getByRole('link', { name: 'Whole app (Esc)' }).click();
  await page.locator('.dz-side').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'The app on Mobile web' }).locator('svg').count(), 1);
  assert.deepEqual(errors, []);
});

test('the player walks a story: next, back and the keys move the step, and its box follows', async (t) => {
  const { server, page, errors } = await serve(t, 'fresh-player', { log: STALE_LOG.slice(-2) });
  const { steps } = MAP.stories.find((one) => one.id === 'loop');
  await page.goto(`${server.url}#design/loop`);
  const dock = page.locator('.dz-dock');
  await dock.waitFor();
  const at = (n) => page.locator('.dz-dock .dz-note', { hasText: `${n} / ${steps.length}` }).waitFor();
  await at(1);
  assert.equal(await dock.getByRole('button', { name: 'Step back (Left)' }).isDisabled(), true);
  await dock.getByRole('button', { name: 'Next step (Right)' }).click();
  await at(2);
  assert.equal(await text(page.locator('.dz-step[aria-current="true"] span')), steps[1].action);
  await page.keyboard.press('ArrowRight');
  await at(3);
  await dock.getByRole('button', { name: 'Step back (Left)' }).click();
  await at(2);
  await page.keyboard.press('Escape');
  await dock.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

const ID = 'fresh-0001';
const SCREEN = {
  id: 'plan-board',
  title: 'Plan with the board',
  view: 'plan',
  width: 1440,
  theme: 'dark',
  exists: true,
};

function seedSession(home, root, { on = null } = {}) {
  let session = {
    id: ID,
    root,
    idea: 'A board in Plan',
    state: 'done',
    provider: 'claude',
    costUsd: 0.5,
    decisions: [
      {
        id: 'screens',
        question: 'Screens',
        options: [JSON.stringify([SCREEN])],
        after: [],
        status: 'settled',
        answer: JSON.stringify([SCREEN]),
      },
    ],
    outline: [],
    draft: {
      title: 'Board',
      body: '## What to build\nA board.',
      tickets: [{ id: 'b', title: 'Board', body: 'The board.', model: 'Tier 2', blockedBy: [], screens: [SCREEN.id] }],
    },
    impact: {
      story: { text: 'As an owner, I want a board in Plan.', stories: [] },
      places: [
        { id: 'plan', name: 'Plan', change: 'modify', note: 'A board', ok: true },
        ...(on ? [{ id: 'map', name: 'Map', change: 'modify', note: 'A row', ok: true, on }] : []),
        { id: 'ticket', name: 'Ticket inspector', change: 'modify', note: 'A link', ok: true, ...(on ? { on } : {}) },
      ],
      ways: [],
      files: [],
      interfaces: [],
      components: [],
      assets: [],
      screens: [{ id: SCREEN.id, place: 'plan', name: 'Plan', ok: true }],
      decisions: [],
    },
    choices: {},
    signoff: {},
    approved: {},
    revisions: [],
  };
  session = revise(session, { by: 'planner', what: 'Wrote the draft', costUsd: 0.5, parts: ['story', 'code', 'ui'] });
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${ID}.json`), JSON.stringify(session));
}

async function openStory({ root, home, server, page }, seed) {
  seedSession(home, root, seed);
  await page.goto(`${server.url}#/plan/${ID}`);
  await page.locator('[data-item="tile:story"]').click();
  await page.locator('.design[data-seated] .ct-box').waitFor();
}

const changed = (page) =>
  page.locator('.dz-place[data-agreed]').evaluateAll((all) => all.map((one) => one.dataset.id).toSorted());

test('the UX view of a plan warns that places of the plan changed since the capture, and marks their old shots', async (t) => {
  const world = await serve(t, 'fresh-story');
  const { page, spawned, errors } = world;
  await openStory(world);
  const warn = page.locator('.dz-strip[data-state="aged"]');
  await warn.waitFor();
  assert.equal(await warn.getAttribute('data-tone'), 'amber');
  assert.equal(
    await text(warn.locator('.dz-said')),
    'Out of date: the UX map is 13 commits old, and 1 place this plan changes has changed since ' +
      'Plan was captured at b044e023 on 13 Dec. The planner and the designer read that shot, so they may plan against screens that are gone.',
  );
  assert.equal(await page.locator('.dz-strip').count(), 1);
  assert.equal(await warn.getByRole('button', { name: 'Hide until something changes' }).count(), 0);
  await page.locator('.dz-stage[data-marked] .dz-place[data-id="plan"][data-stale]').waitFor();
  assert.equal(await text(page.locator('.dz-place[data-id="plan"] .dz-badge')), '9 commits since capture');
  assert.equal(await page.locator('.dz-place[data-stale]').count(), 3);
  assert.equal(await page.locator('.dz-place[data-id="ticket"]').getAttribute('data-stale'), null);
  await warn.getByRole('button', { name: 'Unmark them' }).click();
  assert.equal(await page.locator('.dz-stage[data-marked]').count(), 0);
  await warn.getByRole('button', { name: 'Capture the screens' }).click();
  await page.locator('.dz-strip[data-state="running"]').waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['loop']);
  assert.deepEqual(errors, []);
});

test('hiding the age of the capture in the UX view alone does not hide the warning of a plan', async (t) => {
  const world = await serve(t, 'fresh-hidden');
  const { server, page, errors } = world;
  await page.goto(`${server.url}#design`);
  await page.getByRole('button', { name: 'Hide until something changes' }).click();
  await page.locator('.dz-strip').waitFor({ state: 'detached' });
  await openStory(world);
  await page.locator('.dz-strip[data-state="aged"]').waitFor();
  assert.equal(await page.locator('.dz-stage[data-marked]').count(), 1);
  await page.evaluate(() => {
    location.hash = '#design';
  });
  await page.locator('.design:not([data-seated]) .dz-place').first().waitFor();
  assert.equal(await page.locator(':is(.dz-strip, .dz-stage[data-marked])').count(), 0);
  assert.deepEqual(errors, []);
});

test('the UX view of a plan draws it on every captured variant, and says which ones lose a change', async (t) => {
  const world = await serve(t, 'fresh-variants', { mobile: true });
  const { page, errors } = world;
  await openStory(world);
  const reach = page.locator('.ct-box .dz-reach');
  const target = page.getByRole('group', { name: 'Target' });
  assert.equal(await target.locator('[aria-pressed="true"]').getAttribute('title'), 'The app on Desktop app');
  assert.equal(await text(reach), 'Not on Mobile web (1).');
  assert.equal(await reach.getAttribute('data-size'), 'line');
  assert.deepEqual(await changed(page), ['plan', 'ticket']);
  await target.getByRole('button', { name: 'The app on Mobile web' }).click();
  await reach.filter({ hasText: '1 change not on Mobile web, dark.' }).waitFor();
  assert.deepEqual(await changed(page), ['plan']);
  assert.equal(await page.locator('.dz-place[data-id="ticket"]').count(), 0);
  assert.match(
    await text(page.locator('.ct-list [data-key="place:ticket"]')),
    /Not on the map\. It is on Desktop app, dark/u,
  );
  await target.getByRole('button', { name: 'The app on Desktop app' }).click();
  await page.locator('.dz-place[data-id="ticket"][data-agreed]').waitFor();
  assert.deepEqual(errors, []);
});

test('a change that says which screens it is for is marked and counted only on those', async (t) => {
  const world = await serve(t, 'fresh-scoped', { mobile: true });
  const { page, errors } = world;
  await openStory(world, { on: ['desktop'] });
  const reach = page.locator('.ct-box .dz-reach');
  assert.equal(await text(reach), 'Every change is on all 2 screens.');
  assert.equal(await reach.getAttribute('data-size'), null);
  assert.deepEqual(await changed(page), ['map', 'plan', 'ticket']);
  await page.getByRole('button', { name: 'The app on Mobile web' }).click();
  await page.locator('.dz-place[data-id="map"]:not([data-agreed])').waitFor();
  assert.deepEqual(await changed(page), ['plan']);
  assert.equal(await text(reach), 'Every change is on all 2 screens.');
  const rows = await page
    .locator(':is([data-key="place:map"], [data-key="place:ticket"]) small:not(.ct-more)')
    .allInnerTexts();
  assert.deepEqual(rows, ['Only on Desktop app', 'Only on Desktop app']);
  assert.deepEqual(errors, []);
});

test('in a plan the keys work the seated UX view: the arrows walk, 0 fits, Escape goes one step out', async (t) => {
  const world = await serve(t, 'fresh-keys', { log: STALE_LOG.slice(-2) });
  const { page, errors } = world;
  await openStory(world);
  const camera = () => page.locator('.dz-world').evaluate((el) => el.style.transform);
  await page.locator('.kit-pick > summary').click();
  await page.locator('.kit-find').fill(MAP.stories.find((one) => one.id === 'loop').story);
  await page.locator('.dz-story').first().click();
  await page.waitForURL(/walk=loop/u);
  await page.locator('.dz-dock').waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ArrowRight');
  await page.waitForURL(/step=/u);
  await page.locator('.dz-dock .dz-note', { hasText: /^2 \//u }).waitFor();
  await page.keyboard.press('ArrowLeft');
  await page.locator('.dz-dock .dz-note', { hasText: /^1 \//u }).waitFor();
  const near = await camera();
  await page.keyboard.press('0');
  await page.waitForFunction((was) => document.querySelector('.dz-world').style.transform !== was, near);
  await page.keyboard.press('Escape');
  await page.locator('.dz-dock').waitFor({ state: 'hidden' });
  const out = await page.evaluate(() => location.hash);
  assert.match(out, /tab=story(?:&auto=on)?$/u);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => location.hash), out);
  assert.deepEqual(errors, []);
});

test('a plan whose map is behind the code waits before UX, and drawing on the old views takes two presses', async (t) => {
  const made = makeArchitectureRepo();
  t.after(() => made.cleanup());
  const { home } = dirs(t, 'views-behind');
  seedSession(home, made.root);
  const file = path.join(home, '.claude', 'swarm-plan', `${ID}.json`);
  const plan = { ...JSON.parse(readFileSync(file, 'utf8')), impact: undefined, signoff: undefined };
  writeFileSync(file, JSON.stringify({ ...plan, scope: { at: 1, hash: scopeHash(plan) } }));
  const { spawn, spawned } = fakeSpawn();
  const server = await startServer({ root: made.root, port: 0, home, exec: async () => ({ code: 0, out: '' }), spawn });
  t.after(() => server.close());
  await server.loaded?.();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  await page.goto(`${server.url}v2#plan/${ID}`);
  const note = page.locator('[data-item="views-note"]');
  await note.waitFor();
  assert.match(await text(note), /^Nothing is drawn yet: the Architecture map is behind the code/u);
  assert.match(await text(page.locator('.vf-menu > summary')), /behind/u);
  assert.equal(await text(page.locator('[data-item="update-views"]')), 'Bring the Architecture map up to date');
  const old = page.locator('[data-item="old-views"]');
  await old.click();
  await page.locator('[data-item="old-views"][data-sure]').waitFor();
  assert.equal(await text(old), 'Press again: every drawing gets the mark Old views');
  assert.equal(spawned.length, 0, 'no turn of the planner has started');
});
