import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { places as dirs } from '../../fixtures/plan-session.mjs';
import { MAP } from '../v2/views/design/design-map.fixture.mjs';
import { revise } from '../plan/webui-revisions.mjs';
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

function seedSession(home, root, { ticketOn = null } = {}) {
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
        {
          id: 'ticket',
          name: 'Ticket inspector',
          change: 'modify',
          note: 'A link',
          ok: true,
          ...(ticketOn ? { on: ticketOn } : {}),
        },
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

test('the Story lens warns that places of the plan changed since the capture, and hatches their old shots', async (t) => {
  const { root, home, server, page, spawned, errors } = await serve(t, 'fresh-story');
  seedSession(home, root);
  await page.goto(`${server.url}#/plan/${ID}`);
  await page.locator('[data-item="tile:story"]').click();
  const warn = page.locator('.pc-side > .lens-fresh');
  await warn.waitFor();
  assert.equal(
    await text(warn.locator('.lens-fresh-text > b')),
    'The Design map is 13 commits old; 1 place this plan changes has changed since.',
  );
  assert.equal(
    (await warn.locator('.lens-fresh-text > p').textContent()).replace(/\s+/g, ' ').trim(),
    'Plan was captured at b044e023 on 13 Dec. The planner and the designer read those shots, so they may plan against screens that are gone.',
  );
  assert.equal(await page.locator('.pc-side > .lens-fresh:first-child').count(), 1, 'the warning heads the list');
  await page.locator('.dx-place[data-id="plan"][data-stale]').waitFor();
  assert.equal(await text(page.locator('.dx-place[data-id="plan"] .dx-old')), '◷ old shot · 13 Dec');
  assert.equal(await page.locator('.dx-place[data-stale]').count(), 3);
  assert.equal(await page.locator('.dx-place[data-id="ticket"]').getAttribute('data-stale'), null);
  await warn.getByRole('button', { name: 'Capture the screens' }).click();
  await warn.getByRole('button', { name: 'Re-capturing…' }).waitFor();
  assert.deepEqual(spawned[0].args.slice(1), ['loop']);
  assert.deepEqual(errors, []);
});

test('the Story lens draws the plan on every captured variant, and says which ones lose a change', async (t) => {
  const { root, home, server, page, errors } = await serve(t, 'fresh-variants', { mobile: true });
  seedSession(home, root);
  await page.goto(`${server.url}#/plan/${ID}`);
  await page.locator('[data-item="tile:story"]').click();
  const bar = page.locator('[data-bar="variants"]');
  await bar.waitFor();
  assert.equal(await bar.locator('[aria-label="Target"] [aria-pressed="true"]').textContent(), 'Desktop app');
  assert.match(await text(bar.locator('.pc-reach')), /Also not on Mobile web, dark \(1\)/u);
  await page.locator('.dx-place[data-id="ticket"]').waitFor();
  await bar.getByRole('button', { name: 'Mobile web' }).click();
  await page
    .locator('[data-bar="variants"] [aria-label="Target"] [aria-pressed="true"]', { hasText: 'Mobile web' })
    .waitFor();
  assert.match(
    await text(page.locator('[data-bar="variants"] .pc-reach')),
    /1 change of the plan not on Mobile web, dark/u,
  );
  assert.equal(await page.locator('.dx-place[data-id="ticket"]').count(), 0);
  const gone = page.locator('.pc-list .pc-flag[title*="Desktop app, dark"]');
  assert.match(
    await gone.first().getAttribute('title'),
    /not on the map on Mobile web, dark; the map has it on Desktop app, dark/u,
  );
  await page.locator('[data-bar="variants"]').getByRole('button', { name: 'Desktop app' }).click();
  await page.locator('.dx-place[data-id="ticket"]').waitFor();
  assert.deepEqual(errors, []);
});

test('a change that says which screens it is for is drawn and counted only on those', async (t) => {
  const { root, home, server, page, errors } = await serve(t, 'fresh-scoped', { mobile: true });
  seedSession(home, root, { ticketOn: ['desktop'] });
  await page.goto(`${server.url}#/plan/${ID}`);
  await page.locator('[data-item="tile:story"]').click();
  const bar = page.locator('[data-bar="variants"]');
  await bar.waitFor();
  assert.match(await text(bar.locator('.pc-reach')), /Every change of the plan is on all 2 screens/u);
  const row = page.locator('.pc-row[data-key="place:ticket"]');
  assert.match(await row.innerText(), /Ticket inspector/u);
  assert.equal(await row.getAttribute('data-off'), null);
  await bar.getByRole('button', { name: 'Mobile web' }).click();
  await page.locator('.pc-row[data-key="place:ticket"][data-off]').waitFor();
  assert.equal(await page.locator('.pc-row[data-key="place:ticket"] .pc-flag').count(), 0);
  assert.match(await text(page.locator('.pc-row[data-key="place:ticket"]')), /not on this screen/u);
  assert.deepEqual(errors, []);
});

test('a screen of the UI part whose view changed since the capture has a note; Draw anyway hides it for that screen', async (t) => {
  const { root, home, server, page, errors } = await serve(t, 'fresh-ui');
  seedSession(home, root);
  await page.goto(`${server.url}#/plan/${ID}`);
  await page.locator('[data-item="tile:ui"]').click();
  const note = page.locator('.pc-page .pu-fresh');
  await note.waitFor();
  assert.equal(
    await text(note.locator('.lens-fresh-text')),
    'Plan, the view this screen redraws, changed since the Design capture. Its shot is from 13 Dec (b044e023); ' +
      '9 commits changed views/plan/ since. The designer starts from that shot.',
  );
  await note.getByRole('button', { name: 'Draw anyway' }).click();
  await note.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('[data-item="tile:ui"]').click();
  await page.locator('.pc-page > *').first().waitFor();
  assert.equal(await page.locator('.pu-fresh').count(), 0);
  assert.deepEqual(errors, []);
});
