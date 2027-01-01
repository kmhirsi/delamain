import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../../../server/webui-server.mjs';
import { loopWhile } from '../../../../runner/loop/loop-while.mjs';
import { fileBrowser } from '../../../../fixtures/file-browser.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'webui');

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

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function tempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

const CHANGED = [
  { path: 'src/camera.mjs', part: 'Rendering', area: 'Camera' },
  { path: 'src/slots.mjs', part: 'Saves', area: 'Slots' },
];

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
  mkdirSync(path.join(root, 'tree'));
  git('config', 'core.worktree', path.join(root, 'tree'));
  const parts = CHANGED.map(({ part }) => ({ name: part, interfaceFiles: [] }));
  const areas = CHANGED.map(({ part, area }) => ({ name: area, part }));
  const snapshot = { sha: head, parts, areas, files: CHANGED };
  writeFileSync(path.join(root, '.claude', 'swarm', 'architecture.json'), JSON.stringify(snapshot));
}

async function webui(t, { phase = 'blocked', changed = false, testJobs } = {}) {
  const root = tempDir('webui-ticket-box-');
  const home = tempDir('webui-ticket-box-home-');
  let server = null;
  t.after(async () => {
    await server?.close();
    for (const dir of [root, home]) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
  cpSync(FIXTURE, root, { recursive: true });
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  const tickets = { 316: { ...RUN.tickets[316], phase, ...(testJobs === undefined ? {} : { testJobs }) } };
  writeFileSync(path.join(swarm, 'p312.json'), JSON.stringify({ ...RUN, tickets }));
  writeFileSync(
    path.join(swarm, 'p312.log'),
    [
      '10:00 START p312 base parent/312',
      '10:00 #316 round 1 tier1 medium: code+test',
      '10:20 #316 round 2 tier1 high: code',
      '10:40 #316 round 3 tier1 high: code',
      ...(phase === 'blocked' ? ['10:50 #316 STOP blocked: no land node', '10:51 FINISHED'] : []),
      '',
    ].join('\n'),
  );
  if (changed) {
    changeFiles(root);
  }
  server = await startServer({ root, port: 0, exec, spawn, home });
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

const { chrome, skip: SKIP } = await fileBrowser();
const OPTIONS = { timeout: 60e3, skip: SKIP };

async function open(t, run, before = null) {
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const url = await webui(t, run);
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  const sent = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/action', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  page.on('dialog', (dialog) => void dialog.accept('Look at the edges'));
  await before?.(page);
  await page.goto(`${url}/#feature/312?sel=316`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const box = page.locator('.ex-box');
  await box.waitFor({ state: 'visible' });
  return { page, box, errors, sent };
}

const textOf = async (locator) => {
  const text = await locator.innerText();
  return text.replaceAll(/\s+/gu, ' ');
};

const roundOf = async (box, n) =>
  (await box.locator('.ex-rounds > li', { hasText: `Round ${n}` }).textContent()).replaceAll(/\s+/gu, ' ');

async function sentAfter(page, sent, count = 1) {
  for await (const _ of loopWhile((i) => i < 100 && sent.length < count)) {
    await page.waitForTimeout(50);
  }
  assert.equal(sent.length, count, `requests: ${JSON.stringify(sent)}`);
  return sent.at(-1);
}

void test('a selected ticket opens its box with the title, the reason, the cost and the tier', OPTIONS, async (t) => {
  const { box, errors } = await open(t);
  const text = await textOf(box);
  assert.match(text, /#316\b/u);
  assert.match(text, /Feature graph: ticket nodes and edges/u);
  assert.match(text, /Stopped after 3 rounds/u);
  assert.match(await textOf(box.locator('.ex-why').first()), /The land node is missing/u);
  assert.match(text, /\$1\.10/u);
  assert.match(text, /tier 1/iu);
  assert.equal(await box.locator('.st-seat[data-seat="review"]').count(), 1, 'the team of the ticket');
  assert.deepEqual(errors, []);
});

const openFold = async (box, name) => {
  await box.locator('summary').filter({ hasText: name }).first().click();
};

void test('the rounds come newest first, each with its verdict, its cost and its findings', OPTIONS, async (t) => {
  const { box } = await open(t);
  await openFold(box, 'Rounds');
  const names = await box.locator('.ex-rounds .ex-round b').allTextContents();
  assert.deepEqual(names, ['Round 3', 'Round 2', 'Round 1']);
  const [first, second] = await Promise.all([roundOf(box, 1), roundOf(box, 2)]);
  assert.match(first, /Sent back by the reviewer/u);
  assert.match(first, /\$0\.50/u);
  assert.match(first, /Edges draw over nodes/u);
  assert.match(first, /No test for the cycle guard/u);
  assert.match(second, /Small fixes/u);
  assert.match(second, /npm run check failed/u);
  assert.match(second, /prettier: 1 file not formatted/u);
});

void test('Try again answers the question of the stopped ticket with Retry', OPTIONS, async (t) => {
  const { page, box, sent } = await open(t);
  await box.getByRole('button', { name: 'Try again' }).click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'answer');
  assert.equal(body.args.label, 'Retry');
});

void test('On another tier sends the retry action with the model', OPTIONS, async (t) => {
  const { page, box, sent } = await open(t);
  await box.locator('summary').filter({ hasText: 'On another tier' }).click();
  await box.getByRole('button', { name: /tier 3$/iu }).click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'retry');
  assert.deepEqual(body.args, { n: 316, model: 'tier3' });
});

void test('Debug asks for a prompt and sends the debug action', OPTIONS, async (t) => {
  const { page, box, sent } = await open(t);
  await box.locator('.ex-more summary').click();
  await box.getByRole('button', { name: /debug/iu }).click();
  const prompt = page.locator('textarea:visible').last();
  await prompt.fill('Look at the edges');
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

void test('Split it sends the split action of the run for a stopped ticket', OPTIONS, async (t) => {
  const { page, box, sent } = await open(t);
  await box.getByRole('button', { name: 'Split it' }).click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'split');
  assert.equal(body.args.n, 316);
});

void test('Hold is one of the answers of a stopped ticket', OPTIONS, async (t) => {
  const { box } = await open(t);
  await box.getByRole('button', { name: /^hold$/iu }).waitFor({ state: 'visible' });
});

void test('Esc closes the box and drops the selection', OPTIONS, async (t) => {
  const { page, box, errors } = await open(t);
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !location.hash.includes('sel='));
  assert.deepEqual(errors, []);
});

const UPDATED = '2026-11-29T10:00:00Z';

const ticketData = (editable) => ({
  brief: {
    body: 'The old text.',
    acceptance: [],
    seam: '',
    blockedBy: [],
    blocks: [],
    warnings: [{ kind: 'no-seam', text: 'No test seam' }],
    title: 'Feature graph: ticket nodes and edges',
    model: 'Tier 1',
    editable,
    updatedAt: UPDATED,
  },
  diff: { text: '', cut: false },
  transcripts: [],
});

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
  await openFold(view.box, 'Brief');
  await view.box.getByText('The old text.').waitFor();
  return { ...view, posted };
}

const editButton = (box) => box.getByRole('button', { name: /^\W*edit\b/iu });

void test('the brief of a started ticket has the warnings and no Edit', OPTIONS, async (t) => {
  const { box, errors } = await openBrief(t, false);
  await box.getByText('No test seam').first().waitFor({ state: 'visible' });
  assert.equal(await editButton(box).count(), 0);
  assert.deepEqual(errors, []);
});

void test('Edit shows for a Todo ticket, and Save sends the edit', OPTIONS, async (t) => {
  const { page, box, errors, posted } = await openBrief(t, true);
  await box.getByText('No test seam').first().waitFor({ state: 'visible' });
  await editButton(box).click();
  const title = box.getByLabel(/^title/iu);
  assert.equal(await title.inputValue(), 'Feature graph: ticket nodes and edges');
  const text = box.locator('textarea').first();
  assert.equal(await text.inputValue(), 'The old text.');
  assert.match(await textOf(box), /stage/iu, 'the note says when Edit goes away');
  await title.fill('A new title');
  await text.fill('A new text.');
  await box.getByLabel(/model/iu).selectOption('Tier 2');
  await box.getByRole('button', { name: /^\W*save\b/iu }).click();
  await page.waitForTimeout(500);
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
  assert.equal(body.edit.model, 'Tier 2');
  assert.deepEqual(errors, []);
});

const PROPOSED = 'The old text.\n\n## Test seam\n\n`graph.mjs` exports `layout`.';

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
  await view.box
    .getByRole('button', { name: /^\W*fix\b/iu })
    .first()
    .click();
  const body = await sentAfter(view.page, asked);
  return { ...view, asked: body };
}

const proposalHead = (box) => box.getByText(/test seam\s*·\s*proposed by fix/iu).first();
const keepButton = (box) => box.getByRole('button', { name: /keep and save/iu });
const discardButton = (box) => box.getByRole('button', { name: /^\W*discard\b/iu });

void test('Fix shows the proposal, and Keep and save posts the edit', OPTIONS, async (t) => {
  const { page, box, errors, posted, asked } = await openFix(t);
  assert.equal(asked.key, 'p312');
  assert.equal(asked.n, 316);
  assert.equal(asked.confirm, true);
  await proposalHead(box).waitFor({ state: 'visible' });
  assert.match(await textOf(box), /graph\.mjs.{0,20}exports.{0,20}layout/u);
  await discardButton(box).waitFor({ state: 'visible' });
  assert.equal(posted.length, 0, 'nothing is saved before Keep and save');
  await keepButton(box).click();
  const body = await sentAfter(page, posted);
  assert.equal(body.key, 'p312');
  assert.equal(body.n, 316);
  assert.equal(body.confirm, true);
  assert.equal(body.updatedAt, UPDATED);
  assert.equal(body.edit.body.trim(), PROPOSED);
  assert.deepEqual(errors, []);
});

void test('Discard drops the proposal and saves nothing', OPTIONS, async (t) => {
  const { page, box, errors, posted } = await openFix(t);
  await proposalHead(box).waitFor({ state: 'visible' });
  await discardButton(box).click();
  await proposalHead(box).waitFor({ state: 'hidden' });
  await box.getByText('The old text.').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(300);
  assert.equal(posted.length, 0);
  assert.deepEqual(errors, []);
});

void test('a failed Fix says why and leaves the brief as it was', OPTIONS, async (t) => {
  const reply = { status: 400, json: { error: 'The model is overloaded' } };
  const { page, box, errors, posted } = await openFix(t, reply);
  await page
    .getByText(/The model is overloaded/u)
    .first()
    .waitFor({ state: 'visible' });
  await box.getByText('The old text.').first().waitFor({ state: 'attached' });
  assert.equal(await proposalHead(box).count(), 0);
  assert.equal(await keepButton(box).count(), 0);
  assert.equal(posted.length, 0);
  assert.deepEqual(errors, []);
});

const linkTo = (box, { part, area }) => box.locator(`a[href="#codebase/${part}/${area}"]`);
const codebaseLinks = (box) => box.locator('a[href^="#codebase"]');

void test(
  'the changes of a ticket in progress show its places, and one opens the focus of its area',
  OPTIONS,
  async (t) => {
    const { page, box, errors } = await open(t, { phase: 'running', changed: true });
    await openFold(box, 'Changes');
    await linkTo(box, CHANGED[1]).waitFor({ state: 'visible' });
    assert.equal(await codebaseLinks(box).count(), CHANGED.length);
    const listed = await textOf(box);
    for (const { part, area } of CHANGED) {
      assert.match(listed, new RegExp(`${part} › ${area}`, 'u'));
    }
    await linkTo(box, CHANGED[1]).click();
    await page.waitForFunction(() => location.hash === '#codebase/Saves/Slots');
    assert.deepEqual(errors, []);
  },
);

for (const [name, run] of [
  ['with no places', { phase: 'running' }],
  ['that is done', { phase: 'done', changed: true }],
]) {
  void test(`a ticket ${name} has none in its box`, OPTIONS, async (t) => {
    const { box, errors } = await open(t, run);
    await box.locator('summary').filter({ hasText: 'Rounds' }).waitFor();
    assert.equal(await codebaseLinks(box).count(), 0);
    assert.deepEqual(errors, []);
  });
}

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

async function openCheck(t, uiTab, check = null) {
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
  const names = async () => {
    const all = await view.box.locator('[data-part] > details > summary').allInnerTexts();
    return all.map((name) => name.replaceAll(/\s+/gu, ' ').trim());
  };
  await view.box.locator('summary').filter({ hasText: 'Brief' }).waitFor();
  return { ...view, names };
}

void test('a ticket with no Mockup: line has no UI check', OPTIONS, async (t) => {
  const { box, names, errors } = await openCheck(t, { mockup: false, failed: 0 });
  await openFold(box, 'Brief');
  await box.getByText('The whole ticket').waitFor();
  assert.deepEqual(await names(), ['Rounds 3', 'Brief']);
  assert.deepEqual(errors, []);
});

void test('the UI check shows the head, the checks and the views of the last round', OPTIONS, async (t) => {
  const { box, names, errors } = await openCheck(t, { mockup: true, failed: 1 }, UI_CHECK);
  await box.locator('summary').filter({ hasText: 'UI check' }).waitFor();
  assert.ok((await names()).includes('UI check 1 failed'), 'the fold counts the failed checks');
  await openFold(box, 'UI check');
  await box.getByText('UI review · round 1 · FAIL').waitFor();
  const shown = await textOf(box);
  assert.match(shown, /opus/u);
  assert.match(shown, /\$0\.42/u);
  assert.match(shown, /1 of 3 checks pass/u);
  assert.match(shown, /The title is 12 px below the list/u);
  assert.match(shown, /The tones are a draft/u);
  assert.match(shown, /DOM boxes/u);
  assert.match(shown, /docs\/mockups\/p5\/board\/v2\.html/u);
  const views = ['Side by side', 'Overlay', 'Changed pixels'];
  await Promise.all(views.map(async (view) => box.getByRole('button', { name: view }).waitFor()));
  assert.equal(await box.locator('img[src^="/ui-image.png"]').count(), 2, 'the mockup and the built shot');
  await box.getByRole('button', { name: 'Overlay' }).click();
  await box.locator('input[type=range]').waitFor();
  await box.getByRole('button', { name: 'Side by side' }).click();
  assert.equal(await box.locator('input[type=range]').count(), 0);
  const light = box.getByRole('button', { name: /^light$/iu });
  await light.click();
  assert.equal(await box.locator('img[src$="light"]').count(), 1);
  assert.equal(await box.locator('img[src$="dark"]').count(), 0);
  assert.deepEqual(errors, []);
});

void test('the UI check has no theme switch when one theme was shot', OPTIONS, async (t) => {
  const [screen] = UI_CHECK.screens;
  const one = { ...UI_CHECK, screens: [{ ...screen, shots: { dark: screen.shots.dark } }] };
  const { box } = await openCheck(t, { mockup: true, failed: 1 }, one);
  await openFold(box, 'UI check');
  await box.getByText('1 of 3 checks pass').waitFor();
  assert.equal(await box.getByRole('button', { name: /^(?:light|dark)$/iu }).count(), 0);
});

void test('a UI check that has not run says so', OPTIONS, async (t) => {
  const { box, errors } = await openCheck(t, { mockup: true, failed: 0 }, null);
  await openFold(box, 'UI check');
  await box.getByText('No UI check yet.').waitFor();
  assert.deepEqual(errors, []);
});

void test('Test files at once shows the value of the ticket and posts the testJobs action', OPTIONS, async (t) => {
  const { page, box, sent } = await open(t, { testJobs: 2 });
  await box.locator('.ex-more summary').click();
  await box.getByRole('button', { name: /test files at once/iu }).click();
  const pick = page.getByRole('combobox', { name: 'Test files at once' });
  assert.equal(await pick.inputValue(), '2');
  await pick.selectOption('1');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  const body = await sentAfter(page, sent);
  assert.equal(body.key, 'p312');
  assert.equal(body.action, 'testJobs');
  assert.deepEqual(body.args, { n: 316, jobs: 1 });
});
