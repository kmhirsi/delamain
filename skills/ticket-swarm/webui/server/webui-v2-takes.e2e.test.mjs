// The takes of a mockup in the plan session, in a browser (SPEC 5.5, 5.12): Options draws two takes, the one being
// drawn has Stop, Continue with B folds the others, the History tab draws the track map with the folded takes and
// Unfold, Branch makes a take from a version with the ask bar's words, and Approve D1 instead moves the approval.
// A question in the History of the plan is answered in the dock and makes no revision.
// The stage and the side panel clip nothing at 1440x800 and 1440x900: the mockup fits, the foot is above the dock.
// End-to-end: a real server and browser, with a fake designer that plays recorded answers; no provider runs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { fakeClaude, init, places, result } from '../../fixtures/plan-session.mjs';
import { saveMockup } from '../plan/webui-mockups.mjs';
import { revise } from '../plan/webui-revisions.mjs';
import { startServer } from './webui-server.mjs';

const ID = 'takes-0001';
const SCREEN = {
  id: 'home-shelf',
  title: 'Home with the shelf',
  view: 'home',
  width: 1440,
  theme: 'dark',
  exists: true,
};
const doc = (marker) => `<!doctype html><html><body><h1>Pinned repos</h1><p>${marker}</p></body></html>`;
const drawn = (marker, cost) =>
  [init, result({ result: `Here it is.\n\`\`\`html\n${doc(marker)}\n\`\`\``, total_cost_usd: cost })].join('');
const checks = [
  init,
  result({
    result: `Checks.\n\`\`\`json\n${JSON.stringify([{ id: 'shelf', kind: 'present', text: 'The shelf', a: { role: 'heading', name: 'Pinned repos' } }])}\n\`\`\``,
    total_cost_usd: 0.05,
  }),
].join('');

/** A question of the interview, settled with `answer`. */
const settled = (id, question, answer) => ({ id, question, options: [answer], after: [], status: 'settled', answer });

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await closeBrowser(browser);
});

/** A done session with a draft, its impact and three versions of one screen, all take A. */
async function seed(home, root) {
  // One after the other: each draw takes the next version number.
  await ['a1', 'a2', 'a3'].reduce(
    (done, marker) => done.then(() => saveMockup({ home, id: ID, screen: SCREEN.id, html: doc(marker) })),
    Promise.resolve(),
  );
  let session = {
    id: ID,
    root,
    idea: 'Pin my repos on Home',
    state: 'done',
    provider: 'claude',
    costUsd: 0.5,
    decisions: [settled('screens', 'Screens', JSON.stringify([SCREEN]))],
    outline: [],
    draft: {
      title: 'Pins',
      body: '## What to build\nA shelf.',
      tickets: [
        { id: 'b', title: 'Shelf on Home', body: 'The shelf.', model: 'Sonnet', blockedBy: [], screens: [SCREEN.id] },
      ],
    },
    impact: {
      story: { text: 'As an owner, I want my pins on Home.', stories: [] },
      places: [],
      ways: [],
      files: [],
      interfaces: [],
      components: [],
      assets: [],
      screens: [{ id: SCREEN.id, place: 'home', name: 'Home', ok: true }],
      decisions: [],
    },
    choices: {},
    signoff: {},
    approved: {},
    revisions: [],
    mockupVersions: { [SCREEN.id]: { 2: { parent: 1, restored: false }, 3: { parent: 2, restored: false } } },
  };
  session = revise(session, { by: 'planner', what: 'Wrote the draft', costUsd: 0.5, parts: ['story', 'code', 'ui'] });
  session.mockupChat = [1, 2, 3].map((version) => ({
    screen: SCREEN.id,
    version,
    parent: version > 1 ? version - 1 : null,
    ask: version > 1 ? `Change ${version}` : '',
    answer: `Drew a${version}.`,
    costUsd: 0.12,
    rev: 1,
  }));
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${ID}.json`), JSON.stringify(session));
}

test('takes: draw two, stop shows while one draws, continue with B, the track map, unfold, branch, approve instead', async (t) => {
  const { root, home } = places(t, 'takes');
  await seed(home, root);
  let releaseC;
  // B1 (v4), C1 (v5) once released, the checks of B1, D1 (v6) branched from A3, the checks of D1.
  const { calls, spawn } = fakeClaude([
    drawn('b1', 0.14),
    { wait: new Promise((resolve) => (releaseC = resolve)), output: drawn('c1', 0.12) },
    checks,
    drawn('d1', 0.13),
    checks,
  ]);
  const server = await startServer({ root, port: 0, home, exec: async () => ({ code: 0, out: '' }), spawn });
  t.after(() => server.close());
  await server.loaded?.();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const at = (name) => page.locator(`[data-item="${name}"]`);
  const word = () => at('sub:ui:screens').locator('.pf-word').textContent();
  const saved = () => JSON.parse(readFileSync(path.join(home, '.claude', 'swarm-plan', `${ID}.json`), 'utf8'));

  await page.goto(`${server.url}#/plan/${ID}`);
  await at('part:ui').click();
  // Options: 3 takes in all from the version shown, a line each; Draw sends those lines.
  await at('options').click();
  await at('takes-n:3').click();
  await at('take-hint:B').fill('Chips in one line');
  await at('take-hint:C').fill('A column at the left');
  await at('draw-takes').click();
  await at('take-stop:C').waitFor();
  assert.equal(await word(), 'drawing take C');
  assert.ok(calls[0].stdin.includes('Chips in one line'), 'take B is told its line');
  releaseC();
  await at('take-stop:C').waitFor({ state: 'detached' });
  await at('take-go:C').waitFor();
  assert.equal(await word(), '3 takes to pick');
  assert.deepEqual(
    saved().takes[SCREEN.id].map((x) => [x.id, x.title]),
    [
      ['A', ''],
      ['B', 'Chips in one line'],
      ['C', 'A column at the left'],
    ],
  );

  // Continue with B folds A and C, and B1 shows.
  await at('take-go:B').click();
  await page.waitForFunction(() => document.querySelector('[data-item="takes-folded"]')?.textContent.includes('+2'));
  assert.equal(await word(), 'B1 to approve');

  // The History tab: the track map, B1 to approve, A and C as dashed rows; Unfold brings A back.
  await at('side:history').click();
  await at('track-map').waitFor();
  const rows = at(`versions:${SCREEN.id}`).locator(':scope > li');
  assert.match(await rows.first().textContent(), /B1.*to approve/u);
  assert.equal(await page.locator('li.ph-folded').count(), 2);
  await at(`unfold:${SCREEN.id}:A`).click();
  await page.waitForFunction(() => document.querySelectorAll('li.ph-folded').length === 1);
  assert.equal(saved().takes[SCREEN.id].find((x) => x.id === 'A').folded, false);

  // Approve B1 (a checks turn runs), then Branch from B1 with nothing typed: the ask bar asks for words.
  await at('side:signoff').click();
  await at(`approve:${SCREEN.id}:4`).click();
  await page.waitForFunction((n) => !document.querySelector(`[data-item="approve:${n}:4"]`), SCREEN.id);
  assert.equal(saved().approved[SCREEN.id], 4);
  // B1 is shown and has no links: Branch from A3 with nothing typed asks for words in the ask bar.
  await at('side:history').click();
  assert.equal(await at(`branch-v:${SCREEN.id}:4`).count(), 0);
  await at(`branch-v:${SCREEN.id}:3`).click();
  await page.locator('.lens-note').waitFor();
  assert.match(await page.locator('.lens-note').textContent(), /Say in the ask bar what the new take tries/u);
  await at('ask').fill('Two a row, roomier');
  await at(`branch-v:${SCREEN.id}:3`).click();
  await page.waitForFunction((n) => document.querySelector(`[data-item="versions:${n}"] li[data-v="6"]`), SCREEN.id);
  // The file of v6 shows before the turn ends and the session keeps its parent: wait for the session.
  const kept = (tries) =>
    saved().mockupVersions?.[SCREEN.id]?.[6] || tries === 0
      ? Promise.resolve()
      : new Promise((resolve) => setTimeout(resolve, 100)).then(() => kept(tries - 1));
  await kept(300);
  const d1 = saved().takes[SCREEN.id].find((x) => x.id === 'D');
  assert.deepEqual([d1.from, d1.folded], [3, false]);
  assert.equal(saved().mockupVersions[SCREEN.id][6].parent, 3);
  assert.ok(calls.at(-1).stdin.includes('Two a row, roomier'), 'the branch sends the words of the ask bar');
  await page.waitForFunction(
    (n) => /D1.*from A3/u.test(document.querySelector(`[data-item="versions:${n}"] li[data-v="6"]`)?.textContent ?? ''),
    SCREEN.id,
  );
  // The approval stays on B1 until Approve D1 instead moves it.
  assert.equal(saved().approved[SCREEN.id], 4);
  await at(`approve:${SCREEN.id}:6`).waitFor();
  assert.equal(await at(`approve:${SCREEN.id}:6`).textContent(), 'Approve D1 instead');
  await at(`approve:${SCREEN.id}:6`).click();
  await page.waitForFunction((n) => !document.querySelector(`[data-item="approve:${n}:6"]`), SCREEN.id);
  assert.equal(saved().approved[SCREEN.id], 6);
  assert.equal(await word(), 'D1 approved');
  assert.deepEqual(errors, []);
});

test('a question in the History of the plan is answered in the dock and changes nothing', async (t) => {
  const { root, home } = places(t, 'question');
  await seed(home, root);
  let release;
  const { calls, spawn } = fakeClaude([
    {
      wait: new Promise((resolve) => (release = resolve)),
      output: [init, result({ result: 'r1 wrote the draft; nothing changed since.', total_cost_usd: 0.03 })].join(''),
    },
  ]);
  const server = await startServer({ root, port: 0, home, exec: async () => ({ code: 0, out: '' }), spawn });
  t.after(() => server.close());
  await server.loaded?.();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const at = (name) => page.locator(`[data-item="${name}"]`);
  const saved = () => JSON.parse(readFileSync(path.join(home, '.claude', 'swarm-plan', `${ID}.json`), 'utf8'));
  const was = saved();

  await page.goto(`${server.url}#/plan/${ID}`);
  await at('history').click();
  await at('rev:1').click();
  await at('ask').fill('What did r1 change?');
  await at('ask-send').click();
  await page.locator('[data-item="questions"] [data-state="reading"]').waitFor();
  assert.match(await at('questions').textContent(), /Reading the History from r1/u);
  release();
  await page.waitForFunction(() =>
    document.querySelector('[data-item="questions"]')?.textContent.includes('nothing changed since'),
  );
  assert.match(await at('questions').textContent(), /about r1.*read only, no revision/u);
  assert.ok(calls[0].stdin.includes('What did r1 change?'), 'the planner is asked the question');
  const now = saved();
  assert.deepEqual(now.draft, was.draft);
  assert.equal(now.revisions.length, was.revisions.length);
  assert.deepEqual(
    now.questions.map((q) => [q.question, q.rev]),
    [['What did r1 change?', 1]],
  );
  assert.deepEqual(errors, []);
});

/** The bottom of the stage and the side panel's body scrolled to their foot, of the last thing in each, and the top of the dock. */
const feet = async (page) => {
  const [main, side] = await page.evaluate(
    (sels) =>
      sels.map((sel) => {
        const el = document.querySelector(sel);
        el.scrollTop = el.scrollHeight;
        let last = el;
        while (last.lastElementChild) last = last.lastElementChild;
        const bottom = el.getBoundingClientRect().bottom;
        return { bottom, last: last.getBoundingClientRect().bottom, fits: el.scrollHeight <= el.clientHeight };
      }),
    ['.pf-work > .pf-main', '.pf-side-body'],
  );
  const dock = await page.locator('.pf-dock').evaluate((el) => el.getBoundingClientRect().top);
  return { dock, main, side };
};

/** The UI part of the plan with its History tab open, in a page of 1440 by `height`. */
async function uiPart(t, url, height) {
  const page = await browser.newPage({ viewport: { width: 1440, height } });
  t.after(() => page.close());
  const at = (name) => page.locator(`[data-item="${name}"]`);
  await page.goto(`${url}#/plan/${ID}`);
  await at('part:ui').click();
  await at('add-screen').waitFor();
  await page.waitForFunction(() => document.querySelector('.pu-figure .pu-png')?.complete);
  await at('side:history').click();
  await at(`versions:${SCREEN.id}`).waitFor();
  return { height, ...(await feet(page)) };
}

test('the stage clips nothing: the mockup fits above Add a screen, and the foot of the stage and the side panel is above the dock', async (t) => {
  const { root, home } = places(t, 'clip');
  await seed(home, root);
  const { spawn } = fakeClaude([]);
  const server = await startServer({ root, port: 0, home, exec: async () => ({ code: 0, out: '' }), spawn });
  t.after(() => server.close());
  await server.loaded?.();
  const looks = await Promise.all([800, 900].map((height) => uiPart(t, server.url, height)));
  for (const { height, dock, main, side } of looks) {
    // The mockup scales to the stage: Add a screen shows under it with no scroll.
    assert.ok(main.fits, `at ${height}: the stage needs no scroll`);
    for (const [name, part] of Object.entries({ main, side })) {
      assert.ok(part.last <= part.bottom + 0.5, `at ${height}: the last thing in ${name} can be scrolled into view`);
      assert.ok(part.bottom <= dock + 0.5, `at ${height}: ${name} ends above the dock`);
    }
  }
});
