// The ticket inspector: its head, the round cards, the actions and Esc. SPEC sections 4.2 and 5.3.
// The rungs of the ladder rail are in webui-v2-ladder-rail.test.mjs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../runner/loop-while.mjs';
import { closeBrowser, launchBrowser } from '../fixtures/browser.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');

const stamp = (mins) => new Date(Date.UTC(2026, 10, 29, 10, mins)).toISOString();
const round = (n, effort, verdict) => ({
  round: n,
  tier: { model: 'haiku', effort },
  verdict,
  stage: 'review',
  startedAt: stamp(n * 20),
  endedAt: stamp(n * 20 + 10),
});
const agent = (role, mins, costUsd) => ({ role, model: 'haiku', effort: 'medium', ms: mins * 60e3, costUsd });

/** Round 1 is a review FAIL, round 2 a soft FAIL of a repo gate, round 3 a stop at the review. */
const HISTORY = [
  {
    ...round(1, 'medium', 'fail'),
    agents: [agent('coder', 7, 0.17), agent('tester', 4, 0.06), agent('reviewer', 3, 0.27)],
    gates: [{ cmd: 'npm run typecheck', ok: true, ms: 12e3 }],
    findings: [
      { role: 'coder', severity: 'major', text: 'src/graph.mjs:4: Edges draw over nodes' },
      { role: 'tester', severity: 'minor', text: 'src/graph.test.mjs: No test for the cycle guard' },
    ],
  },
  {
    ...round(2, 'high', 'soft'),
    stage: 'gates',
    agents: [agent('coder', 9, 0.41)],
    gates: [{ cmd: 'npm run check', ok: false, ms: 31e3 }],
    findings: [{ role: 'coder', severity: null, text: 'prettier: 1 file not formatted' }],
  },
  {
    ...round(3, 'high', 'fail'),
    agents: [agent('coder', 5, 0.19)],
    gates: [{ cmd: 'npm run test:fast', ok: true, ms: 34e3 }],
    findings: [{ role: 'coder', severity: 'blocker', text: 'src/graph.mjs: The land node is missing' }],
  },
];

const RUN = {
  base: 'parent/312',
  tickets: {
    316: { phase: 'blocked', rounds: 3, failures: 1, cost: 1.1, reason: 'no land node', history: HISTORY },
  },
};

/** The fake `exec` and `spawn`: the page starts no process. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function makeTempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/** Remove `dir` once its users are closed: `t.after` hooks run in the order they were added. */
const removeDir = (t, dir) =>
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// The files that the branch of ticket 316 changes, and their places on the map.
const CHANGED = [
  { path: 'src/camera.mjs', part: 'Rendering', area: 'Camera' },
  { path: 'src/slots.mjs', part: 'Saves', area: 'Slots' },
];

/** Makes `root` a git repo where `ticket/316` changed the files of `CHANGED`, with a map snapshot of them. */
function changeFiles(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'parent/312');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', '.no-hooks');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('checkout', '-q', '-b', 'ticket/316');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const file of CHANGED) {
    writeFileSync(path.join(root, file.path), 'export const one = 1;\n');
    git('add', file.path);
  }
  git('commit', '-q', '-m', 'work');
  git('checkout', '-q', 'parent/312');
  const head = git('rev-parse', 'HEAD').trim();
  // With its work tree elsewhere, `root` is no checkout for the server: it keeps the recorded data of the fixture.
  mkdirSync(path.join(root, 'tree'));
  git('config', 'core.worktree', path.join(root, 'tree'));
  const parts = CHANGED.map(({ part }) => ({ name: part, interfaceFiles: [] }));
  const areas = CHANGED.map(({ part, area }) => ({ name: area, part }));
  const snapshot = { sha: head, parts, areas, files: CHANGED };
  writeFileSync(path.join(root, '.claude', 'swarm', 'architecture.json'), JSON.stringify(snapshot));
}

/**
 * A server on a copy of the fixture with the run p312. It starts no process. `phase` is that of ticket 316;
 * with `changed`, its branch changed the files of `CHANGED`.
 */
async function webui(t, { phase = 'blocked', changed = false, testJobs } = {}) {
  const root = makeTempDir('webui-inspector-');
  const home = makeTempDir('webui-inspector-home-');
  cpSync(FIXTURE, root, { recursive: true });
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  const tickets = { 316: { ...RUN.tickets[316], phase, ...(testJobs === undefined ? {} : { testJobs }) } };
  writeFileSync(path.join(swarm, 'p312.json'), JSON.stringify({ ...RUN, tickets }));
  writeFileSync(
    path.join(swarm, 'p312.log'),
    [
      '10:00 START p312 base parent/312',
      '10:00 #316 round 1 haiku medium: code+test',
      '10:20 #316 round 2 haiku high: code',
      '10:40 #316 round 3 haiku high: code',
      ...(phase === 'blocked' ? ['10:50 #316 STOP blocked: no land node', '10:51 FINISHED'] : []),
      '',
    ].join('\n'),
  );
  if (changed) {
    changeFiles(root);
  }
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  removeDir(t, root);
  removeDir(t, home);
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

let chrome = null;

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

// The reason to skip the browser tests, or false. The browser that starts here serves the whole file.
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 60e3, skip: SKIP };

after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
});

/**
 * Keep in `requests` each request of `page` that has not ended. The `/events` stream never ends: it is left out.
 * A request that ended has its answer, so the server no longer runs its git commands in the folder of the test.
 */
function trackRequests(page, requests) {
  page.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/events') {
      requests.add(request);
    }
  });
  for (const ended of ['requestfinished', 'requestfailed']) {
    page.on(ended, (request) => requests.delete(request));
  }
}

/**
 * Wait until `requests` is empty, at most `ms`. A request still answered when the test ends would run git in the
 * folder of the test, and on Windows a program that runs there keeps the folder from being removed.
 */
async function settled(requests, ms = 15e3) {
  if (requests.size > 0 && ms > 0) {
    await sleep(50);
    await settled(requests, ms - 50);
  }
}

/**
 * The page with ticket 316 selected. Each `/action` request is caught: `sent` holds its body. `before(page)` runs
 * before the page loads: the tab bar reads `GET /ticket` as soon as the inspector is drawn, so a route is set here.
 */
async function open(t, run, before = null) {
  // The context is added before the server and the directories, so it closes before they are removed.
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const requests = new Set();
  t.after(() => settled(requests));
  t.after(() => context.close());
  const url = await webui(t, run);
  const page = await context.newPage();
  trackRequests(page, requests);
  page.setDefaultTimeout(8e3);
  const errors = [];
  const sent = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/action', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  // The confirm of the page, if it is a native one.
  page.on('dialog', (dialog) => void dialog.accept('Look at the edges'));
  await before?.(page);
  await page.goto(`${url}/#feature/312?sel=316`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const inspector = page.locator('#inspector');
  await inspector.waitFor({ state: 'visible' });
  return { page, inspector, errors, sent };
}

/** The visible text of the inspector on one line. */
const textOf = async (locator) => {
  const text = await locator.innerText();
  return text.replaceAll(/\s+/gu, ' ');
};

/** The text of the card of round `n`: from its head to the head of the next (older) card. */
async function card(inspector, n) {
  const text = await textOf(inspector);
  const heads = [3, 2, 1].map((k) => ({ k, at: text.search(new RegExp(`Round ${k}\\b(?! ?[✕≈●✓·])`, 'iu')) }));
  const own = heads.find((h) => h.k === n).at;
  assert.ok(own >= 0, `no card of round ${n} in: ${text}`);
  const next = heads.find((h) => h.k === n - 1)?.at;
  return text.slice(own, next ?? text.length);
}

async function sentAfter(page, sent, count = 1) {
  for await (const _ of loopWhile((i) => i < 100 && sent.length < count)) {
    await page.waitForTimeout(50);
  }
  assert.equal(sent.length, count, `requests: ${JSON.stringify(sent)}`);
  return sent.at(-1);
}

const control = (scope, name) =>
  scope
    .getByRole('button', { name })
    .or(scope.getByRole('menuitem', { name }))
    .or(scope.locator('summary').filter({ hasText: name }))
    .first();

void test('a selected ticket opens the inspector with title, tier, rung, cost and plan', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t);
  const text = await textOf(inspector);
  assert.match(text, /#316\b/u);
  assert.match(text, /Feature graph: ticket nodes and edges/u);
  assert.match(text, /rung 2 of 9/iu);
  assert.match(text, /7 left before a stop/iu);
  assert.match(text, /haiku\W+high/iu);
  assert.match(text, /\$1\.10/u);
  assert.match(text, /planned haiku/iu);
  assert.deepEqual(errors, []);
});

void test('the round cards come newest first', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  const cards = await Promise.all([3, 2, 1].map(async (n) => card(inspector, n)));
  const text = await textOf(inspector);
  const at = cards.map((c) => text.indexOf(c));
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    text,
  );
});

void test('a round card lists agents with time and cost, gates with time, merge and review', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  const first = await card(inspector, 1);
  assert.match(first, /coder.{0,60}7 ?m.{0,20}\$0\.17/iu);
  assert.match(first, /tester.{0,60}4 ?m.{0,20}\$0\.06/iu);
  assert.match(first, /review.{0,80}3 ?m.{0,20}\$0\.27/iu);
  assert.match(first, /merge/iu);
  assert.match(first, /typecheck.{0,20}12 ?s/iu);
  const third = await card(inspector, 3);
  assert.match(third, /test:fast.{0,20}34 ?s/iu);
});

void test('a FAIL lists its findings with the role tag and the severity', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  const first = await card(inspector, 1);
  assert.match(first, /FAIL/u);
  assert.match(first, /coder.{0,40}major|major.{0,40}coder/iu);
  assert.match(first, /Edges draw over nodes/u);
  assert.match(first, /tester.{0,40}minor|minor.{0,40}tester/iu);
  assert.match(first, /No test for the cycle guard/u);
  assert.doesNotMatch(first, /does not climb/iu);
});

void test('a soft FAIL says why the tier does not climb', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  const second = await card(inspector, 2);
  assert.match(second, /soft/iu);
  assert.match(second, /npm run check.{0,40}31 ?s|31 ?s.{0,40}npm run check/iu);
  assert.match(second, /prettier: 1 file not formatted/u);
  assert.match(second, /(?:does|did) not climb/iu);
});

void test('Retry sends the retry action of the run', OPTIONS, async (t) => {
  const { page, inspector, sent } = await open(t);
  await control(inspector, /^\W*retry\W*$/iu).click();
  // Retry opens a menu: the plain retry is "Retry now".
  await inspector.getByRole('button', { name: /^retry now$/iu }).click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'retry');
  assert.equal(body.args.n, 316);
  assert.ok(!body.args.model, JSON.stringify(body));
});

void test('Retry on a model sends the retry action with the model', OPTIONS, async (t) => {
  const { page, inspector, sent } = await open(t);
  const model = () => control(page.locator('body'), /^\W*(?:retry on )?opus\W*$/iu);
  // The menu opens from "on a model", or from Retry itself.
  const opener = control(inspector, /on (?:a )?model/iu);
  if (await opener.isVisible()) {
    await opener.click();
  } else {
    await control(inspector, /^\W*retry\b/iu).click();
    const nested = control(page.locator('body'), /on (?:a )?model/iu);
    if (!(await model().isVisible()) && (await nested.isVisible())) {
      await nested.click();
    }
  }
  await model().click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'retry');
  assert.deepEqual(body.args, { n: 316, model: 'opus' });
});

void test('Debug asks for a prompt and sends the debug action', OPTIONS, async (t) => {
  const { page, inspector, sent } = await open(t);
  await control(inspector, /^\W*debug/iu).click();
  const prompt = page.locator('textarea:visible').last();
  await prompt.fill('Look at the edges');
  // The dialog of v1 confirms in 2 steps.
  for await (const _ of loopWhile((step) => step < 2 && sent.length === 0)) {
    await page
      .getByRole('button', { name: /^(?:next|run agent|run|start|send|debug)$/iu })
      .last()
      .click();
    await page.waitForTimeout(300);
  }
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'debug');
  assert.equal(body.args.n, 316);
  assert.equal(body.args.prompt, 'Look at the edges');
});

void test('the actions show Ask for a split and Hold', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  await control(inspector, /ask for a split/iu).waitFor({ state: 'visible' });
  await control(inspector, /^\W*hold\b/iu).waitFor({ state: 'visible' });
});

void test('Esc closes the inspector and drops the selection', OPTIONS, async (t) => {
  const { page, inspector, errors } = await open(t);
  await page.keyboard.press('Escape');
  await inspector.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !location.hash.includes('sel='));
  assert.deepEqual(errors, []);
});

// --- editing from the Brief tab ---

const UPDATED = '2026-11-29T10:00:00Z';

/** What `GET /ticket` gives for ticket 316. */
const ticketData = (editable) => ({
  brief: {
    body: 'The old text.',
    acceptance: [],
    seam: '',
    blockedBy: [],
    blocks: [],
    warnings: [{ kind: 'no-seam', text: 'No test seam' }],
    title: 'Feature graph: ticket nodes and edges',
    model: 'Haiku',
    editable,
    updatedAt: UPDATED,
  },
  diff: { text: '', cut: false },
  transcripts: [],
});

/** The Brief tab of ticket 316. `posted` holds the body of each `POST /ticket/edit`. */
async function openBrief(t, editable) {
  const posted = [];
  const view = await open(t, undefined, async (page) => {
    await page.route(
      (url) => url.pathname === '/ticket',
      async (route) => route.fulfill({ json: ticketData(editable) }),
    );
    await page.route(
      (url) => url.pathname === '/ticket/edit',
      async (route) => {
        posted.push(route.request().postDataJSON());
        await route.fulfill({ json: {} });
      },
    );
  });
  await view.inspector.getByRole('tab', { name: 'Brief' }).click();
  await view.inspector.getByText('The old text.').waitFor();
  return { ...view, posted };
}

const editButton = (inspector) => inspector.getByRole('button', { name: /^\W*edit\b/iu });

void test('the Brief tab of a started ticket has the warnings and no Edit', OPTIONS, async (t) => {
  const { inspector, errors } = await openBrief(t, false);
  await inspector.getByText('No test seam').first().waitFor({ state: 'visible' });
  assert.equal(await editButton(inspector).count(), 0);
  assert.deepEqual(errors, []);
});

void test('Edit shows for a Todo ticket, and Save sends the edit', OPTIONS, async (t) => {
  const { page, inspector, errors, posted } = await openBrief(t, true);
  await inspector.getByText('No test seam').first().waitFor({ state: 'visible' });
  await editButton(inspector).click();
  const title = inspector.getByLabel(/^title/iu);
  assert.equal(await title.inputValue(), 'Feature graph: ticket nodes and edges');
  const text = inspector.locator('textarea').first();
  assert.equal(await text.inputValue(), 'The old text.');
  assert.match(await textOf(inspector), /stage/iu, 'the note says when Edit goes away');
  await title.fill('A new title');
  await text.fill('A new text.');
  await inspector.getByLabel(/model/iu).selectOption('Sonnet');
  await inspector.getByRole('button', { name: /^\W*save\b/iu }).click();
  await page.waitForTimeout(500);
  // Save may ask once before it writes.
  if (posted.length === 0) {
    await page
      .getByRole('button', { name: /^(?:save|confirm|write)\b/iu })
      .last()
      .click();
  }
  const body = await sentAfter(page, posted);
  assert.equal(body.key, 'p312');
  assert.equal(body.n, 316);
  assert.equal(body.confirm, true);
  assert.equal(body.updatedAt, UPDATED);
  assert.equal(body.edit.title, 'A new title');
  assert.equal(body.edit.body, 'A new text.');
  assert.equal(body.edit.model, 'Sonnet');
  assert.deepEqual(errors, []);
});

// --- Fix on the Brief tab ---

const PROPOSED = 'The old text.\n\n## Test seam\n\n`graph.mjs` exports `layout`.';

/** The Brief tab with `POST /ticket/fix` answered by `reply`. `asked` holds the body of each request. */
async function openFix(t, reply = { json: { body: PROPOSED } }) {
  const view = await openBrief(t, true);
  const asked = [];
  await view.page.route(
    (url) => url.pathname === '/ticket/fix',
    async (route) => {
      asked.push(route.request().postDataJSON());
      await route.fulfill(reply);
    },
  );
  await view.inspector
    .getByRole('button', { name: /^\W*fix\b/iu })
    .first()
    .click();
  const body = await sentAfter(view.page, asked);
  return { ...view, asked: body };
}

const proposalHead = (inspector) => inspector.getByText(/test seam\s*·\s*proposed by fix/iu).first();
const keepButton = (inspector) => inspector.getByRole('button', { name: /keep and save/iu });
const discardButton = (inspector) => inspector.getByRole('button', { name: /^\W*discard\b/iu });

void test('Fix shows the proposal, and Keep and save posts the edit', OPTIONS, async (t) => {
  const { page, inspector, errors, posted, asked } = await openFix(t);
  assert.equal(asked.key, 'p312');
  assert.equal(asked.n, 316);
  assert.equal(asked.confirm, true);
  await proposalHead(inspector).waitFor({ state: 'visible' });
  assert.match(await textOf(inspector), /graph\.mjs.{0,20}exports.{0,20}layout/u);
  await discardButton(inspector).waitFor({ state: 'visible' });
  assert.equal(posted.length, 0, 'nothing is saved before Keep and save');
  await keepButton(inspector).click();
  const body = await sentAfter(page, posted);
  assert.equal(body.key, 'p312');
  assert.equal(body.n, 316);
  assert.equal(body.confirm, true);
  assert.equal(body.updatedAt, UPDATED);
  assert.equal(body.edit.body.trim(), PROPOSED);
  assert.deepEqual(errors, []);
});

void test('Discard drops the proposal and saves nothing', OPTIONS, async (t) => {
  const { page, inspector, errors, posted } = await openFix(t);
  await proposalHead(inspector).waitFor({ state: 'visible' });
  await discardButton(inspector).click();
  await proposalHead(inspector).waitFor({ state: 'hidden' });
  await inspector.getByText('The old text.').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
  assert.equal(posted.length, 0);
  assert.deepEqual(errors, []);
});

void test('a failed Fix says why and leaves the brief as it was', OPTIONS, async (t) => {
  const reply = { status: 400, json: { error: 'The model is overloaded' } };
  const { page, inspector, errors, posted } = await openFix(t, reply);
  await page
    .getByText(/The model is overloaded/u)
    .first()
    .waitFor({ state: 'visible' });
  await inspector.getByText('The old text.').first().waitFor({ state: 'visible' });
  assert.equal(await proposalHead(inspector).count(), 0);
  assert.equal(await keepButton(inspector).count(), 0);
  assert.equal(posted.length, 0);
  assert.deepEqual(errors, []);
});

// --- the places of a ticket (SPEC 5.10) ---

const linkTo = (inspector, { part, area }) => inspector.locator(`a[href="#codebase/${part}/${area}"]`);
const codebaseLinks = (inspector) => inspector.locator('a[href^="#codebase"]');

void test('the node and the inspector show the places of a ticket in progress', OPTIONS, async (t) => {
  const { page, inspector, errors } = await open(t, { phase: 'running', changed: true });
  await Promise.all(
    CHANGED.map(async (place) => {
      const link = linkTo(inspector, place);
      await link.waitFor({ state: 'visible' });
      assert.match(await textOf(link), new RegExp(place.area, 'u'));
    }),
  );
  assert.equal(await codebaseLinks(inspector).count(), CHANGED.length);
  const node = await textOf(page.locator('a[href="#feature/312?sel=316"]').first());
  const listed = await textOf(inspector);
  for (const { part, area } of CHANGED) {
    assert.match(node, new RegExp(`${part} › ${area}`, 'u'));
    assert.match(listed, new RegExp(`${part} › ${area}`, 'u'));
  }
  assert.deepEqual(errors, []);
});

void test('a link of a place in the inspector opens the focus of its area', OPTIONS, async (t) => {
  const { page, inspector } = await open(t, { phase: 'running', changed: true });
  await linkTo(inspector, CHANGED[1]).click();
  await page.waitForFunction(() => location.hash === '#codebase/Saves/Slots');
});

void test('a ticket with no places has none in the inspector', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t, { phase: 'running' });
  assert.equal(await codebaseLinks(inspector).count(), 0);
  assert.deepEqual(errors, []);
});

void test('a done ticket has no places in the inspector', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t, { phase: 'done', changed: true });
  assert.equal(await codebaseLinks(inspector).count(), 0);
  assert.deepEqual(errors, []);
});

// --- the UI check tab ---

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const UI_CHECKS = [
  { id: 'a', kind: 'present', text: 'The title is shown', state: 'pass', judge: 'DOM' },
  {
    id: 'b',
    kind: 'layout',
    text: 'The title sits above the list',
    state: 'fail',
    found: 'The title is 12 px below the list',
    judge: 'DOM boxes',
  },
  { id: 'c', kind: 'look', text: 'The tones match', state: 'waived', reason: 'The tones are a draft', judge: 'vision' },
];

/** What `GET /ticket/ui-check` gives for ticket 316: one screen, shot in both themes. */
const UI_CHECK = {
  round: 1,
  verdict: 'FAIL',
  reviewer: { name: 'ui-reviewer', model: 'opus', costUsd: 0.42 },
  screens: [
    {
      id: 'board',
      mockup: { path: 'docs/mockups/p5/board/v2.html', version: '2', png: '/ui-image.png?m' },
      width: 1440,
      theme: 'dark',
      shots: { dark: '/ui-image.png?dark', light: '/ui-image.png?light' },
      checks: UI_CHECKS,
    },
  ],
};

/**
 * The tabs of ticket 316 once `GET /ticket` said `uiTab`, and `GET /ticket/ui-check` gave `check`. The Brief tab is
 * opened and the Timeline tab again, so the tab bar is drawn from the detail.
 */
async function openTabs(t, uiTab, check = null) {
  const view = await open(t, undefined, async (page) => {
    await page.route(
      (url) => url.pathname === '/ticket',
      async (route) => route.fulfill({ json: { ...ticketData(false), uiTab } }),
    );
    await page.route(
      (url) => url.pathname === '/ticket/ui-check',
      async (route) => route.fulfill({ json: check }),
    );
    await page.route(
      (url) => url.pathname === '/ui-image.png',
      async (route) => route.fulfill({ contentType: 'image/png', body: PNG }),
    );
  });
  await view.inspector.getByRole('tab', { name: 'Brief' }).click();
  await view.inspector.getByText('The old text.').waitFor();
  await view.inspector.getByRole('tab', { name: 'Timeline' }).click();
  return view;
}

const tabNames = async (inspector) => (await inspector.getByRole('tab').allInnerTexts()).map((name) => name.trim());

void test('the tabs of a ticket with no Mockup: line have no UI check tab', OPTIONS, async (t) => {
  const { inspector, errors } = await openTabs(t, { mockup: false, failed: 0 });
  const names = await tabNames(inspector);
  assert.deepEqual(names.slice(0, 4), ['Timeline', 'Brief', 'Diff', 'Transcripts']);
  assert.ok(!names.some((name) => /ui check/iu.test(name)), names.join(', '));
  assert.equal(await inspector.getByRole('tab', { name: /ui check/iu }).count(), 0);
  assert.deepEqual(errors, []);
});

void test(
  'the tabs of a ticket with a Mockup: line have the UI check tab, and its badge counts the failed checks',
  OPTIONS,
  async (t) => {
    const { inspector, errors } = await openTabs(t, { mockup: true, failed: 2 }, UI_CHECK);
    const tab = inspector.getByRole('tab', { name: /^UI check/u });
    await tab.waitFor();
    assert.equal((await tab.innerText()).replaceAll(/\s+/gu, ' ').trim(), 'UI check 2');
    assert.ok((await tabNames(inspector)).includes('Orchestrator #312'), 'the feed tab stays');
    assert.deepEqual(errors, []);
  },
);

void test('the UI check tab shows the head, the checks and the views of the last round', OPTIONS, async (t) => {
  const { inspector, errors } = await openTabs(t, { mockup: true, failed: 1 }, UI_CHECK);
  await inspector.getByRole('tab', { name: /^UI check/u }).click();
  await inspector.getByText('UI review · round 1 · FAIL').waitFor();
  const shown = await textOf(inspector);
  assert.match(shown, /opus/u);
  assert.match(shown, /\$0\.42/u);
  assert.match(shown, /1 of 3 checks pass/u);
  assert.match(shown, /The title is 12 px below the list/u);
  assert.match(shown, /The tones are a draft/u);
  assert.match(shown, /DOM boxes/u);
  assert.match(shown, /docs\/mockups\/p5\/board\/v2\.html/u);
  const views = ['Side by side', 'Overlay', 'Changed pixels'];
  await Promise.all(views.map(async (view) => inspector.getByRole('button', { name: view }).waitFor()));
  assert.equal(await inspector.locator('img[src^="/ui-image.png"]').count(), 2, 'the mockup and the built shot');
  await inspector.getByRole('button', { name: 'Overlay' }).click();
  await inspector.locator('input[type=range]').waitFor();
  await inspector.getByRole('button', { name: 'Side by side' }).click();
  assert.equal(await inspector.locator('input[type=range]').count(), 0);
  assert.deepEqual(errors, []);
});

void test('the UI check tab has the theme switch when both themes were shot', OPTIONS, async (t) => {
  const { inspector } = await openTabs(t, { mockup: true, failed: 1 }, UI_CHECK);
  await inspector.getByRole('tab', { name: /^UI check/u }).click();
  const light = inspector.getByRole('button', { name: /^light$/iu });
  await light.click();
  assert.equal(await inspector.locator('img[src$="light"]').count(), 1);
  assert.equal(await inspector.locator('img[src$="dark"]').count(), 0);
});

void test('the UI check tab has no theme switch when one theme was shot', OPTIONS, async (t) => {
  const [screen] = UI_CHECK.screens;
  const one = { ...UI_CHECK, screens: [{ ...screen, shots: { dark: screen.shots.dark } }] };
  const { inspector } = await openTabs(t, { mockup: true, failed: 1 }, one);
  await inspector.getByRole('tab', { name: /^UI check/u }).click();
  await inspector.getByText('1 of 3 checks pass').waitFor();
  assert.equal(await inspector.getByRole('button', { name: /^(?:light|dark)$/iu }).count(), 0);
});

void test('the UI check tab before the first UI check says so', OPTIONS, async (t) => {
  const { inspector, errors } = await openTabs(t, { mockup: true, failed: 0 }, null);
  await inspector.getByRole('tab', { name: /^UI check/u }).click();
  await inspector.getByText('No UI check yet.').waitFor();
  assert.deepEqual(errors, []);
});
void test('the Test files at once menu shows the current value and posts the testJobs action', OPTIONS, async (t) => {
  const { page, inspector, sent } = await open(t, { testJobs: 2 });
  const menu = control(inspector, /test files at once/iu);
  assert.match(await menu.innerText(), /2/u, 'the current value is shown');
  await menu.click();
  await inspector.getByRole('button', { name: /^2$/u }).first().waitFor();
  await inspector.getByRole('button', { name: /^1$/u }).first().click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'testJobs');
  assert.equal(body.args.n, 316);
  assert.equal(body.args.value ?? body.args.jobs, 1);
});

void test('the Test files at once menu shows Default when the ticket has no value', OPTIONS, async (t) => {
  const { inspector } = await open(t);
  const menu = control(inspector, /test files at once/iu);
  assert.match(await menu.innerText(), /default/iu);
});

// The live gate panel in the running round of the Timeline (#317, SPEC 5.3). A fake DOM, no browser.
await import('./v2/agent-test-dom.mjs');
const { gatePanel, updateGatePanel } = await import('./v2/timeline.mjs');
const { showTicket } = await import('./v2/inspector.mjs');

const file = (name, ok = true) => ({ file: name, ok });
const CMDS = [
  { cmd: 'npm run check', state: 'ok', ms: 21e3 },
  { cmd: 'npm run lint:md', state: 'cached', ms: 0 },
  { cmd: 'npm run test:unit', state: 'run', ms: 0 },
  { cmd: 'node health/suppressions.mjs', state: 'wait', ms: 0 },
];

/** The gate of a ticket at its third command, `done` of 1000 files. */
const liveGate = (recent, done = 412) => ({
  mode: 'count',
  pct: done / 10,
  done,
  total: 1000,
  cmd: 'npm run test:unit',
  i: 3,
  of: 4,
  eta: 90e3,
  elapsedMs: 60e3,
  recent,
  end: null,
  cmds: CMDS,
});

const LOCK_WAIT = {
  name: 'gates',
  since: '2026-12-09T11:57:00.000Z',
  ahead: 1,
  queue: [316],
  holder: { ticket: 318, role: null, testing: true },
  waitedMs: 180e3,
};

/** Ticket `n` in its first round, running at its gates, with the fields of `more`. */
const gateTicket = (n, more = {}) => ({
  n,
  title: 'Feature graph: ticket nodes and edges',
  phase: 'progress',
  step: 'gates',
  run: 'p300',
  round: 1,
  rounds: 1,
  history: [
    {
      round: 1,
      tier: { model: 'opus', effort: 'medium' },
      verdict: 'running',
      stage: 'gates',
      startedAt: '2026-12-09T11:40:00.000Z',
      agents: [],
      gates: [],
      findings: [],
    },
  ],
  ...more,
});

const flat = (el) => el.textContent.replaceAll(/\s+/gu, ' ');
const countOf = (text, part) => text.split(part).length - 1;

/** The deepest element under `el` whose text holds `text`. */
const holderOf = (el, text) => el.all().findLast((c) => c.textContent.includes(text));

/** The running round of the Timeline of `ticket` in a fresh inspector. */
function runningRound(ticket) {
  const inspector = new document.body.constructor('aside');
  const feature = { n: 300, title: 'Test motion', tickets: [ticket] };
  const model = { runs: [], features: [], hive: { agents: [] }, decisions: [] };
  const nav = { inspector, post: () => {}, redraw: () => {} };
  showTicket(ticket, { feature, model, nav });
  const shown = inspector.querySelector('[data-verdict="running"]');
  assert.ok(shown, 'the Timeline shows the running round');
  return shown;
}

void test('with a gate, the running round shows one row per command in order, the running one with its count', () => {
  const runCard = runningRound(gateTicket(318, { gate: liveGate([file('a.test.mjs')]) }));
  const text = flat(runCard);
  const at = CMDS.map(({ cmd }) => text.indexOf(cmd));
  assert.ok(
    at.every((i) => i !== -1),
    `each command has a row: ${text}`,
  );
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    'done and cached first, then the running one, then those to come',
  );
  for (const { cmd } of CMDS) {
    assert.equal(countOf(text, cmd), 1, `one row for ${cmd}`);
  }
  const running = holderOf(runCard, 'npm run test:unit');
  const runRow = running.parentElement?.textContent.includes('1000') ? running.parentElement : running;
  assert.match(flat(runRow), /412/u, 'the running command shows its count');
  assert.match(flat(runRow), /1000|1,000/u, 'the running command shows its total');
  const cached = holderOf(runCard, 'npm run lint:md');
  assert.match(flat(cached.parentElement ?? cached), /cached/iu, 'the cached command says so');
  assert.doesNotMatch(
    flat(holderOf(runCard, 'node health/suppressions.mjs')),
    /412/u,
    'a command to come has no count',
  );
});

void test('the gate panel shows the time left', () => {
  const panel = gatePanel(gateTicket(318, { gate: liveGate([]) }));
  assert.ok(panel, 'a ticket with a gate has a panel');
  assert.match(flat(panel), /left/iu);
});

void test('the ticker shows the recent files in order', () => {
  const panel = gatePanel(gateTicket(318, { gate: liveGate([file('a.test.mjs'), file('b.test.mjs', false)]) }));
  const text = flat(panel);
  assert.ok(text.includes('a.test.mjs') && text.includes('b.test.mjs'), text);
  assert.ok(text.indexOf('a.test.mjs') < text.indexOf('b.test.mjs'), 'oldest first');
});

void test('a new snapshot adds only the new files to the ticker and updates the panel in place', () => {
  const first = [file('a.test.mjs'), file('b.test.mjs', false)];
  const panel = gatePanel(gateTicket(318, { gate: liveGate(first) }));
  const kept = holderOf(panel, 'a.test.mjs');
  updateGatePanel(panel, gateTicket(318, { gate: liveGate([...first, file('c.test.mjs')], 600) }));
  const text = flat(panel);
  for (const name of ['a.test.mjs', 'b.test.mjs', 'c.test.mjs']) {
    assert.equal(countOf(text, name), 1, `${name} is shown once: ${text}`);
  }
  assert.ok(text.indexOf('b.test.mjs') < text.indexOf('c.test.mjs'), 'the new file comes after the old ones');
  assert.equal(holderOf(panel, 'a.test.mjs'), kept, 'a file already shown stays as it was');
  assert.match(text, /600/u, 'the count is that of the new snapshot');
  updateGatePanel(panel, gateTicket(318, { gate: liveGate([...first, file('c.test.mjs')], 600) }));
  assert.equal(countOf(flat(panel), 'c.test.mjs'), 1, 'the same snapshot again adds nothing');
});

void test('with a lock wait and no gate, the panel shows the place in line, the holder and the wait', () => {
  const ticket = gateTicket(316, { lockWait: LOCK_WAIT });
  const panel = gatePanel(ticket);
  assert.ok(panel, 'a waiting ticket has a panel');
  const text = flat(panel);
  assert.match(text, /2nd in line/iu);
  assert.match(text, /#318/u, 'it names the holder');
  assert.match(text, /\b3\s*m/u, 'it shows how long it waited');
  const inRound = flat(runningRound(ticket));
  assert.match(inRound, /2nd in line/iu, 'the running round shows the waiting panel');
  assert.match(inRound, /#318/u);
});

void test('without a gate or a lock wait there is no panel', () => {
  const ticket = gateTicket(318);
  assert.equal(gatePanel(ticket), null);
  const text = flat(runningRound(ticket));
  assert.doesNotMatch(text, /in line/iu);
  assert.doesNotMatch(text, /left/iu);
});
