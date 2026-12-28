import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { SKILLS } from '../../health/coverage-record.mjs';
import { PLAN_TOOL } from '../../mcp/plan-mcp.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { DEFAULT_PIPELINE } from '../../runner/pipeline/pipeline.mjs';
import { RUBRIC } from '../../runner/ladder/rubric.mjs';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { tierNumber } from '../v2/shell/marks.mjs';
import { gitInit, leanImpact } from '../../fixtures/draft-harness.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const tierWords = (model) => new RegExp(String.raw`\bT(?:ier )?${tierNumber(model)}\b`, 'iu');

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const BOARD = path.join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'agents', 'board.json');
const SESSION = '5e5a1b2c-3333-4444-8555-666677778888';

const line = (value) => `${JSON.stringify(value)}\n`;
const turn = (input) =>
  [
    line({ type: 'system', subtype: 'init', session_id: SESSION }),
    line({
      type: 'assistant',
      session_id: SESSION,
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input }],
      },
    }),
    line({
      type: 'result',
      subtype: 'success',
      is_error: false,
      session_id: SESSION,
      total_cost_usd: 0.01,
    }),
  ].join('');

const ASK = turn({
  questions: [
    {
      id: 'storage',
      question: 'Where does the layout live?',
      recommended: 'In the save file',
      options: ['In local storage'],
      after: [],
    },
  ],
});

const SPEC = [
  '## Storage rules',
  '',
  'storage-rule-marker',
  '',
  '## Format rules',
  '',
  'format-rule-marker',
  '',
  '## Other matters',
  '',
  'unrelated-marker',
].join('\n');

const bodyOf = (n, items = 1) =>
  [
    '## What to build',
    '',
    `build-marker-${n} with **bold-marker-${n}**`,
    '',
    '## Acceptance criteria',
    '',
    ...Array.from({ length: items }, (_, i) => `- [ ] accept-marker-${n}-${i}`),
    '',
    '## Test seam',
    '',
    `seam-marker-${n}`,
  ].join('\n');

const ticket = (n, title, extra = {}) => ({
  id: `t${n}`,
  title,
  body: bodyOf(n),
  model: 'Tier 2',
  why: 'A small change.',
  blockedBy: [],
  ...extra,
});

const TITLES = ['Alpha save format', 'Bravo room layout', 'Charlie board load', 'Delta export button'];

const DRAFT = turn({
  questions: [],
  draft: {
    title: 'Save the board layout',
    body: SPEC,
    tickets: [
      ticket(1, TITLES[0]),
      ticket(2, TITLES[1], {
        body: bodyOf(2, 7),
        model: 'Tier 3',
        blockedBy: ['t1'],
        from: { sections: ['Storage rules', 'Format rules'], decisions: ['storage'] },
      }),
      ticket(3, TITLES[2], { blockedBy: ['t2'] }),
      ticket(4, TITLES[3]),
    ],
  },
});

function fakeClaude(streams) {
  const queue = [...streams];
  return (command, argv) => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.resume();
    child.kill = () => true;
    const output = Array.isArray(argv) && argv.includes('--mcp-config') ? (queue.shift() ?? '') : '';
    setImmediate(() => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

const UNITS = [
  { name: 'ui', about: 'about-ui-marker', when: 'when-ui-marker' },
  { name: 'zeta-unit', about: 'about-zeta-marker', when: 'when-zeta-marker' },
];

function addUnits(root) {
  const dir = path.join(root, 'docs', 'agents');
  mkdirSync(dir, { recursive: true });
  const profiles = Object.fromEntries(UNITS.map(({ name, about, when }) => [name, { about, when }]));
  writeFileSync(path.join(dir, 'pipeline.json'), JSON.stringify({ ...DEFAULT_PIPELINE, profiles }));
}

function canStartClaude(t, root) {
  for (const name of SKILLS) {
    const dir = path.join(root, '.claude', 'skills', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), '');
  }
  const saved = process.env.CLAUDE_BIN;
  process.env.CLAUDE_BIN = process.execPath;
  t.after(() => {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, 'CLAUDE_BIN');
    } else {
      process.env.CLAUDE_BIN = saved;
    }
  });
}

async function webui(t, extra = [], { tracker, units } = {}) {
  const root = tempDir(t, 'webui-v2-plan-');
  cpSync(FIXTURE, root, { recursive: true });
  if (tracker) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    cpSync(BOARD, path.join(root, 'docs', 'agents', 'board.json'));
    canStartClaude(t, root);
  }
  if (units) {
    addUnits(root);
  }
  const home = tempDir(t, 'webui-v2-plan-home-');
  const server = await startServer({
    root,
    port: 0,
    exec: tracker?.exec ?? exec,
    spawn: fakeClaude([ASK, DRAFT, ...extra]),
    home,
  });
  t.after(() => server.close());
  await server.loaded?.();
  if (tracker) {
    gitInit(root);
  }
  const url = server.url.replace(/\/$/u, '');
  const post = async (route, body) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const { id } = await post('/plan', { idea: 'save the board layout per room' });
  const session = await post('/plan/answer', { id, answers: { storage: 'In the save file' } });
  assert.equal(session.draft?.tickets.length, 4, 'the session has the draft');
  const read = await fetch(`${url}/plan?id=${id}`, { signal: AbortSignal.timeout(10e3) });
  return { url, id, home, post, session: await read.json() };
}

async function signAll({ id, home, post }) {
  const file = path.join(home, '.claude', 'swarm-plan', `${id}.json`);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  const impact = leanImpact();
  const revisions = saved.revisions.map((r) => Object.assign({}, r, { snap: { ...r.snap, impact } }));
  writeFileSync(file, JSON.stringify({ ...saved, impact, revisions }));
  await post('/plan/scope', { id });
  await post('/plan/signoff', { id, lens: 'story', on: true });
  await post('/plan/signoff', { id, lens: 'code', on: true });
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

const cardOf = (page, n) => page.locator(`.pf-main .canvas [data-item="node:t${n}"]`);
const ticketsOf = (page) => page.locator('.pf[data-part="tickets"]');
const CREATE = /^Create (?:\d+ tickets?|the missing tickets)$/u;

async function open(t, { extra = [], before, tracker, units, unsigned = false } = {}) {
  const served = await webui(t, extra, { tracker, units });
  const { url, id, session } = served;
  await before?.({ url, id });
  if (!unsigned) {
    await signAll(served);
  }
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${url}/#plan/${id}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const tickets = ticketsOf(page);
  await page.locator('.pf').waitFor();
  if (unsigned) {
    assert.equal(await tickets.count(), 0, 'no ticket shows before the scope is approved');
  } else {
    await cardOf(page, 1).waitFor();
  }
  const middle = tickets.locator('.pf-main');
  const article = middle.locator('article[data-ticket]');
  const row = (n) => cardOf(page, n);
  const back = async () => {
    const button = middle.locator('[data-item="graph"]');
    if ((await button.count()) > 0) {
      await button.click();
    }
    await middle.locator('.canvas').waitFor();
  };
  const pick = async (n) => {
    await back();
    await row(n).click();
    await eventually(async () => (await row(n).getAttribute('aria-current')) === 'true', `ticket ${n} is picked`);
  };
  const select = async (n) => {
    await pick(n);
    await row(n).press('Enter');
    await article.getByText(`build-marker-${n}`).waitFor();
  };
  return { page, middle, article, row, back, pick, select, errors, session, url, id, served };
}

const textOf = async (locator) => {
  const text = await locator.innerText();
  return text.replaceAll(/\s+/gu, ' ');
};

const blueOutline = (card) =>
  card.evaluate((el) => {
    const style = getComputedStyle(el);
    if (style.outlineStyle !== 'solid' || Number.parseFloat(style.outlineWidth) === 0) {
      return false;
    }
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    canvas.fillStyle = style.outlineColor;
    canvas.fillRect(0, 0, 1, 1);
    const [r, , b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return a > 128 && b > r + 40;
  });

const SCOPE_HELP = /Click a line to change its answer/u;

void test('with a draft, the middle column shows a ticket and not the questions', OPTIONS, async (t) => {
  const { page, middle, row, select, errors } = await open(t);
  assert.equal(await row(1).isVisible(), true, 'the ticket graph shows');
  await select(1);
  await middle.getByText('build-marker-1').waitFor();
  assert.equal(await page.getByText(SCOPE_HELP).isVisible(), false);
  assert.deepEqual(errors, []);
});

void test('the later steps stay shut until the one before is approved, then Create is on', OPTIONS, async (t) => {
  const { page, served, errors } = await open(t, { unsigned: true });
  const track = page.getByRole('navigation', { name: 'Steps of the plan' });
  const station = (id) => track.locator(`[data-item="tile:${id}"]`);
  const create = page.getByRole('button', { name: CREATE });
  await page.locator('.pf[data-station="spec"]').waitFor();
  assert.equal(await page.locator('.pf-go').innerText(), 'Approve the scope');
  assert.equal(await station('story').getAttribute('aria-disabled'), 'true');
  await station('story').click({ force: true });
  await track.getByText('Opens when Scope is approved.').waitFor();
  assert.equal(await page.locator('.pf[data-station="spec"]').count(), 1, 'the press does not leave the scope');
  await station('tickets').click();
  await ticketsOf(page).getByText(TITLES[0]).first().waitFor();
  assert.equal(await create.count(), 0, 'no Create before the contract is signed');
  await page.getByRole('button', { name: 'Back to Scope' }).click();
  await page.locator('.pf[data-station="spec"]').waitFor();
  await signAll(served);
  await page.reload();
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await ticketsOf(page).getByText(TITLES[0]).first().waitFor();
  assert.equal(await create.isEnabled(), true, 'Create is on in the Tickets step');
  assert.deepEqual(errors, []);
});

void test('the Planner chat sits beside the draft and Ask the planner focuses its box', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { unsigned: true });
  const planner = page.getByRole('complementary', { name: 'Planner' });
  await planner.waitFor();
  assert.equal(await page.locator('.orbit-member[data-key="plan"]').count(), 0, 'no Planner orb in the orbit');
  assert.equal(await planner.locator('[data-pet-slot]').count(), 1, 'the pet lands on the Planner head');
  await page.locator('[data-item="ask-open"]').click();
  await eventually(
    () => page.evaluate(() => document.activeElement?.id === 'plan-ask'),
    'the question box has the focus',
  );
  assert.deepEqual(errors, []);
});

void test('a click on a ticket card selects it with a solid blue outline', OPTIONS, async (t) => {
  const { row, pick, errors } = await open(t);
  await pick(2);
  assert.equal(await blueOutline(row(2)), true, 'the selected card');
  assert.equal(await blueOutline(row(4)), false, 'another card');
  await pick(4);
  assert.equal(await blueOutline(row(4)), true, 'the new selected card');
  assert.equal(await blueOutline(row(2)), false, 'the card selected before');
  assert.deepEqual(errors, []);
});

void test('the selected ticket shows title, model, blockers, what it blocks and warnings', OPTIONS, async (t) => {
  const { article, select, session, errors } = await open(t);
  await select(2);
  const text = await textOf(article);
  assert.ok(text.includes(TITLES[1]), `title: ${text}`);
  assert.match(text, tierWords('tier3'));
  assert.ok(text.includes(TITLES[0]), `its blocker: ${text}`);
  assert.ok(text.includes(TITLES[2]), `what it blocks: ${text}`);
  assert.ok(!text.includes(TITLES[3]), `an unrelated ticket: ${text}`);
  const { warnings } = session.draft.tickets[1];
  assert.ok(warnings.length > 0, 'the ticket has a warning');
  for (const warning of warnings) {
    assert.ok(text.includes(warning.text), `warning "${warning.text}": ${text}`);
  }
  assert.deepEqual(errors, []);
});

void test('the selected ticket shows its whole text as Markdown', OPTIONS, async (t) => {
  const { middle, select } = await open(t);
  await select(2);
  const text = await textOf(middle);
  for (const marker of ['build-marker-2', 'accept-marker-2-0', 'accept-marker-2-6', 'seam-marker-2']) {
    assert.ok(text.includes(marker), `${marker}: ${text}`);
  }
  assert.ok(!text.includes('**'), `bold is rendered: ${text}`);
  assert.ok(!text.includes('##'), `headings are rendered: ${text}`);
  assert.equal(await middle.locator('strong, b').filter({ hasText: 'bold-marker-2' }).count(), 1);
  for await (const name of ['What to build', 'Acceptance criteria', 'Test seam']) {
    assert.ok((await middle.getByRole('heading', { name }).count()) > 0, `heading ${name}`);
  }
});

void test('"From the spec" shows the named sections and decisions with their answers', OPTIONS, async (t) => {
  const { middle, select, errors } = await open(t);
  await select(2);
  const text = await textOf(middle);
  const at = text.search(/from the spec/iu);
  assert.ok(at > text.indexOf('seam-marker-2'), `"From the spec" is under the text: ${text}`);
  const from = text.slice(at);
  for (const want of ['Storage rules', 'storage-rule-marker', 'Format rules', 'format-rule-marker']) {
    assert.ok(from.includes(want), `${want}: ${from}`);
  }
  assert.ok(!from.includes('unrelated-marker'), `a section not named: ${from}`);
  assert.match(from, /Where does the layout live|storage/iu);
  assert.ok(from.includes('In the save file'), `the answer: ${from}`);
  assert.deepEqual(errors, []);
});

void test('a ticket without "from" shows "From the spec" empty, with no error', OPTIONS, async (t) => {
  const { middle, select, errors } = await open(t);
  await select(4);
  const text = await textOf(middle);
  assert.match(text, /from the spec/iu);
  for (const absent of ['storage-rule-marker', 'format-rule-marker', 'unrelated-marker', 'In the save file']) {
    assert.ok(!text.includes(absent), `${absent}: ${text}`);
  }
  assert.deepEqual(errors, []);
});

void test('the track switches between the Questions and the selected ticket', OPTIONS, async (t) => {
  const { page, middle, select, errors } = await open(t);
  await select(2);
  await page.locator('[data-item="tile:interview"]').click();
  await page.getByText(SCOPE_HELP).waitFor();
  assert.equal(await page.locator('.plan-chat .ck-composer').count(), 1, 'one chat, one box');
  await page.getByText('build-marker-2').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1500);
  assert.equal(await page.getByText(SCOPE_HELP).isVisible(), true, 'the Questions stay');
  await page.locator('[data-item="tile:tickets"]').click();
  await middle.getByText('build-marker-2').waitFor();
  await page.getByText(SCOPE_HELP).waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

const readPlan = async ({ url, id }) => {
  const response = await fetch(`${url}/plan?id=${id}`, { signal: AbortSignal.timeout(10e3) });
  return response.json();
};

const editButton = (middle) => middle.getByRole('button', { name: /^edit/iu });

void test('Edit opens a form with title, model rubric, blockers and Write and Preview', OPTIONS, async (t) => {
  const { page, middle, select, errors } = await open(t);
  await select(2);
  await editButton(middle).click();
  const title = middle.getByRole('textbox', { name: /title/iu });
  assert.equal(await title.inputValue(), TITLES[1]);
  const text = await textOf(middle);
  for (const [model, when] of RUBRIC.filter(([name]) => name !== 'Human')) {
    assert.ok(text.includes(model) && text.includes(when), `the rubric of ${model}: ${text}`);
  }
  assert.ok(text.includes(TITLES[0]) || /ticket 1/iu.test(text), `the blocker pill: ${text}`);
  assert.match(text, /\+ ?add/iu);
  for await (const name of [/^write$/iu, /^preview$/iu, /^save/iu, /^cancel$/iu]) {
    const control = middle.getByRole('button', { name }).or(middle.getByRole('tab', { name }));
    assert.equal(await control.first().isVisible(), true, `${name}`);
  }
  assert.equal(await page.getByText('edited by you').count(), 0);
  assert.deepEqual(errors, []);
});

void test('a saved title edit is stored and its card shows "edited by you"', OPTIONS, async (t) => {
  const view = await open(t);
  const { page, middle, back, select, errors } = view;
  await select(2);
  await editButton(middle).click();
  await middle.getByRole('textbox', { name: /title/iu }).fill('Bravo renamed by me');
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/edit'));
  await middle.getByRole('button', { name: /^save/iu }).click();
  await posted;
  await middle.locator('article[data-ticket]').getByText('Bravo renamed by me').waitFor();
  await back();
  const card = cardOf(page, 2).filter({ hasText: 'Bravo renamed by me' });
  await card.getByText('edited by you').waitFor();
  assert.equal(await cardOf(page, 4).getByText('edited by you').count(), 0, 'another card');
  const saved = await readPlan(view);
  assert.equal(saved.draft.tickets.find((x) => x.id === 't2').title, 'Bravo renamed by me');
  assert.deepEqual(errors, []);
});

void test('Cancel closes the edit form and saves nothing', OPTIONS, async (t) => {
  const view = await open(t);
  const { page, middle, select, errors } = view;
  await select(2);
  await editButton(middle).click();
  await middle.getByRole('textbox', { name: /title/iu }).fill('Never saved title');
  await middle.getByRole('button', { name: /^cancel$/iu }).click();
  await middle.getByText('build-marker-2').waitFor();
  assert.equal(await page.getByText('edited by you').count(), 0);
  const saved = await readPlan(view);
  assert.equal(saved.draft.tickets.find((x) => x.id === 't2').title, TITLES[1]);
  assert.deepEqual(errors, []);
});

void test('Drop leaves a ticket out of the draft and Undo brings it back', OPTIONS, async (t) => {
  const view = await open(t);
  const { page, middle, select, errors } = view;
  const kept = async () => {
    const { draft } = await readPlan(view);
    return draft.tickets.some((x) => x.id === 't4' && !x.marks?.includes('dropped'));
  };
  const until = async (wanted) => {
    const end = Date.now() + 5000;
    for await (const _ of loopWhile()) {
      if ((await kept()) === wanted) {
        return;
      }
      assert.ok(Date.now() < end, `ticket 4 in the draft: ${wanted}`);
      await sleep(50);
    }
  };
  await select(4);
  await middle.getByRole('button', { name: /^drop/iu }).click();
  await until(false);
  await page.getByRole('button', { name: /^undo/iu }).first().click();
  await until(true);
  assert.deepEqual(errors, []);
});

void test('the quick ticket form shows "No test seam" under the text, with no Fix button', OPTIONS, async (t) => {
  const { url } = await webui(t);
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${url}/#plan`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.click('[data-item="quick-open"]');
  const form = page.locator('.plan-quick');
  await form.locator('#quick-title').fill('Change the webui');
  await form.locator('#quick-body').fill('Change the webui.');
  const warning = form.getByText('No test seam');
  await warning.waitFor();
  const field = await form.locator('#quick-body').boundingBox();
  const shown = await warning.boundingBox();
  assert.ok(field && shown, 'the text box and the warning are drawn');
  assert.ok(shown.y >= field.y + field.height, 'the warning is under the text box');
  assert.equal(await form.getByRole('button', { name: 'Fix', exact: true }).count(), 0, 'there is no Fix button');
  assert.deepEqual(errors, []);
});

const changeBox = (page) =>
  page
    .getByRole('textbox', { name: /change/iu })
    .or(page.getByPlaceholder(/change/iu))
    .first();

const plannerOf = async (page) => {
  const planner = page.getByRole('complementary', { name: 'Planner' });
  await planner.waitFor();
  return planner;
};

void test('the change box shows the target pill: all tickets, then the ticket', OPTIONS, async (t) => {
  const { page, pick, errors } = await open(t);
  const planner = await plannerOf(page);
  await changeBox(planner).waitFor();
  const scope = planner.locator('.pf-scope');
  await scope.getByText('@ All tickets', { exact: true }).waitFor();
  await pick(2);
  const end = Date.now() + 5000;
  let text = '';
  for await (const _ of loopWhile(() => Date.now() < end)) {
    text = await scope.innerText().catch(() => '');
    if (text.includes(TITLES[1]) && !text.includes('All tickets')) {
      break;
    }
    await sleep(50);
  }
  assert.ok(text.includes(TITLES[1]), `the pill names the selected ticket: ${text}`);
  assert.ok(!text.includes('All tickets'), `the pill is not "All tickets": ${text}`);
  assert.deepEqual(errors, []);
});

const askChange = async ({ url, id }) => {
  const response = await fetch(`${url}/plan/change`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ id, comment: 'merge-marker 1 and 2' }),
    signal: AbortSignal.timeout(10e3),
  });
  assert.equal(response.status, 200, await response.text());
};

void test('a change shows in the conversation as your turn with its comment', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { extra: [DRAFT], before: askChange });
  const planner = await plannerOf(page);
  await planner.locator('.pf-turn').filter({ hasText: 'merge-marker 1 and 2' }).first().waitFor();
  assert.equal(await changeBox(planner).isVisible(), true, 'the change box stays after the round');
  assert.deepEqual(errors, []);
});

const FIXED = turn({
  questions: [],
  draft: {
    title: 'Save the board layout',
    body: SPEC,
    tickets: [
      ticket(1, TITLES[0]),
      ticket(2, TITLES[1], {
        body: bodyOf(2).replace('seam-marker-2', 'fixed-marker'),
        model: 'Tier 3',
        blockedBy: ['t1'],
        from: { sections: ['Storage rules', 'Format rules'], decisions: ['storage'] },
      }),
      ticket(3, TITLES[2], { blockedBy: ['t2'] }),
      ticket(4, TITLES[3]),
    ],
  },
});

const ticket2 = async (view) => (await readPlan(view)).draft.tickets.find((x) => x.id === 't2');
const keepIn = (scope) => scope.getByRole('button', { name: /^keep/iu }).first();
const discardIn = (scope) => scope.getByRole('button', { name: /^discard/iu }).first();

async function fixTwo({ page, article, select }) {
  await select(2);
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/fix'));
  await article.getByRole('button', { name: 'Fix', exact: true }).first().click();
  const request = await posted;
  await keepIn(article).waitFor();
  return request.postDataJSON();
}

const holds = async (check) => {
  try {
    return await check();
  } catch {
    return false;
  }
};

const eventually = async (check, what) => {
  const end = Date.now() + 20e3;
  for await (const _ of loopWhile()) {
    if (await holds(check)) {
      return;
    }
    assert.ok(Date.now() < end, what);
    await sleep(50);
  }
};

void test('Fix shows a suggestion with Keep and Discard in the ticket, and its card says so', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { article, row, back, errors, id } = view;
  assert.deepEqual(await fixTwo(view), { id, ticket: 't2' });
  assert.equal(await discardIn(article).isVisible(), true);
  assert.ok((await textOf(article)).includes('fixed-marker'), 'the suggestion shows');
  await back();
  await row(2).getByText('rewritten').waitFor();
  assert.equal(await row(4).getByText('rewritten').count(), 0, 'another card');
  const saved = await ticket2(view);
  assert.ok(saved.body.includes('seam-marker-2'), 'nothing is applied on its own');
  assert.deepEqual(errors, []);
});

void test('Keep in the ticket view applies the suggestion', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { article, errors } = view;
  await fixTwo(view);
  await keepIn(article).click();
  await eventually(async () => (await ticket2(view)).body.includes('fixed-marker'), 'the suggestion is applied');
  await eventually(async () => (await article.getByRole('button', { name: /^keep/iu }).count()) === 0, 'Keep is gone');
  assert.ok(!(await ticket2(view)).suggestion);
  assert.deepEqual(errors, []);
});

void test('Discard in the ticket view drops the suggestion', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { middle, article, row, back, errors } = view;
  await fixTwo(view);
  await discardIn(article).click();
  await eventually(async () => !(await ticket2(view)).suggestion, 'the suggestion is gone');
  assert.ok((await ticket2(view)).body.includes('seam-marker-2'), 'the ticket stays');
  await eventually(async () => (await keepIn(middle).count()) === 0, 'Keep is gone');
  await back();
  await eventually(async () => (await row(2).getByText('rewritten').count()) === 0, 'the card is clean');
  assert.deepEqual(errors, []);
});

void test('Fix all asks to fix each ticket', OPTIONS, async (t) => {
  const { page, article, row, pick, id, errors } = await open(t, { extra: [FIXED] });
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/fix'));
  await page
    .getByRole('button', { name: /^fix all/iu })
    .first()
    .click();
  const body = (await posted).postDataJSON();
  assert.equal(body.id, id);
  assert.ok(!body.ticket, 'no ticket');
  await row(2).getByText('rewritten').waitFor();
  await pick(2);
  await row(2).press('Enter');
  await keepIn(article).waitFor();
  assert.deepEqual(errors, []);
});

void test('the Tickets station shows the warning count and Create stays on', OPTIONS, async (t) => {
  const { page, session, errors } = await open(t);
  const total = session.draft.tickets.reduce((n, x) => n + x.warnings.length, 0);
  assert.ok(total > 0, 'the draft has a warning');
  const create = page.getByRole('button', { name: CREATE });
  await create.waitFor();
  const said = await textOf(page.locator('.pf-main [data-item="warning-count"]'));
  assert.match(said, new RegExp(String.raw`\b${total}\s+(?:open\s+)?warnings?\b`, 'iu'));
  assert.match(await textOf(page.locator('[data-item="tile:tickets"]')), new RegExp(`${total} to check`, 'u'));
  assert.equal(await create.isEnabled(), true, 'warnings never block');
  assert.deepEqual(errors, []);
});

const EMPTY_SEAM = turn({
  questions: [],
  draft: {
    title: 'Save the board layout',
    body: SPEC,
    tickets: [
      ticket(1, TITLES[0]),
      ticket(2, TITLES[1]),
      ticket(3, TITLES[2]),
      ticket(4, TITLES[3], {
        body: `${bodyOf(4).replace('seam-marker-4', '')}\n\n## Notes\n\nnote-marker`,
      }),
    ],
  },
});

void test('"Write it myself" opens the edit form at the Test seam section', OPTIONS, async (t) => {
  const { middle, select, errors } = await open(t, { extra: [EMPTY_SEAM], before: askChange });
  await select(4);
  await middle
    .getByRole('button', { name: /write it myself/iu })
    .first()
    .click();
  const text = middle.locator('textarea').first();
  await text.waitFor();
  await eventually(async () => text.evaluate((el) => el === document.activeElement), 'the text box has the focus');
  const { value, at } = await text.evaluate((el) => ({ value: el.value, at: el.selectionStart }));
  assert.ok(at >= value.indexOf('## Test seam'), `the cursor ${at} is at the section`);
  assert.ok(at <= value.indexOf('## Notes'), `the cursor ${at} is not past the section`);
  assert.deepEqual(errors, []);
});

const REPO = 'kmhirsi/delamain';
const SYNC_GIT_MS = 40e3;
const FIRST_NUMBER = 501;
const DB = 900_000;

function flag(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) : args[at + 1];
}

const numberIn = (text) => Number(/(?<n>\d+)\/?$/u.exec(String(text))?.groups.n);

function fakeTracker({ failOnce = null } = {}) {
  const issues = new Map();
  let failed = false;
  const view = (n) => ({
    number: n,
    id: n + DB,
    title: issues.get(n).title,
    body: issues.get(n).body,
    state: 'OPEN',
    url: `https://github.com/${REPO}/issues/${n}`,
    comments: [],
  });
  const link = (kind, n, other) => {
    if (kind === 'sub') {
      issues.get(other).parent = n;
    } else {
      issues.get(n).blockedBy.add(other);
    }
  };
  const create = (argv) => {
    const title = flag(argv, '--title');
    if (title === failOnce && !failed) {
      failed = true;
      throw new Error('tracker-down-marker');
    }
    const n = FIRST_NUMBER + issues.size;
    const file = flag(argv, '--body-file');
    const body = flag(argv, '--body') ?? (file ? readFileSync(file, 'utf8') : '');
    issues.set(n, { title, body, parent: null, blockedBy: new Set() });
    if (flag(argv, '--parent')) {
      link('sub', numberIn(flag(argv, '--parent')), n);
    }
    for (const b of flag(argv, '--blocked-by')?.split(',') ?? []) {
      link('blocked', n, numberIn(b));
    }
    return `${view(n).url}\n`;
  };
  const edit = (argv) => {
    const n = numberIn(argv[3]);
    for (const child of flag(argv, '--add-sub-issue')?.split(',') ?? []) {
      link('sub', n, numberIn(child));
    }
    if (flag(argv, '--parent')) {
      link('sub', numberIn(flag(argv, '--parent')), n);
    }
    for (const b of flag(argv, '--add-blocked-by')?.split(',') ?? []) {
      link('blocked', n, numberIn(b));
    }
    return '';
  };
  const api = (argv) => {
    const route = argv.find((a) => /issues\/\d+/u.test(a));
    if (!route) {
      return '';
    }
    const n = Number(/issues\/(?<n>\d+)/u.exec(route).groups.n);
    const field = argv.find((a) => /^(?:sub_issue_id|issue_id)=/u.test(a));
    if (field) {
      link(field.startsWith('sub') ? 'sub' : 'blocked', n, Number(field.split('=')[1]) - DB);
      return '{}';
    }
    const jq = flag(argv, '--jq') ?? flag(argv, '-q');
    if (/sub_issues|blocked_by/u.test(route)) {
      const list = route.includes('sub_issues')
        ? [...issues.keys()].filter((i) => issues.get(i).parent === n)
        : [...(issues.get(n)?.blockedBy ?? [])];
      return jq ? list.join('\n') : JSON.stringify(list.map((i) => view(i)));
    }
    return jq === '.id' ? String(n + DB) : JSON.stringify(view(n));
  };
  const gh = {
    'issue create': create,
    'issue edit': edit,
    'issue list': () => JSON.stringify([...issues.keys()].map((n) => view(n))),
    'issue view': (argv) => JSON.stringify(view(numberIn(argv[3]))),
    'repo view': () => JSON.stringify({ nameWithOwner: REPO }),
  };
  return {
    issues,
    exec: async (args) => {
      await sleep(0);
      const argv = args.map(String);
      const command = argv[0] === 'gh' ? (argv[1] === 'api' ? api : gh[`${argv[1]} ${argv[2]}`]) : null;
      try {
        return { code: 0, out: command ? command(argv) : '' };
      } catch (error) {
        return { code: 1, out: error.message };
      }
    },
  };
}

async function board(t, options) {
  const tracker = fakeTracker(options);
  const view = await open(t, { tracker });
  const actions = [];
  await view.page.route('**/action', (route) => {
    actions.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  const { page } = view;
  const create = page.getByRole('button', { name: CREATE });
  const delegateButton = page.locator('.pf-step').getByRole('button', { name: 'Start the build', exact: true });
  const dialog = page.getByRole('dialog');
  const press = () => create.click({ timeout: SYNC_GIT_MS });
  const publish = async () => {
    await press();
    await eventually(async () => (await readPlan(view)).published?.complete === true, 'the draft is published');
    await eventually(
      async () => (await delegateButton.count()) > 0 && delegateButton.isEnabled(),
      'Start the build is on',
    );
  };
  const starts = () => actions.filter((a) => a.action === 'start');
  return { ...view, tracker, actions, starts, create, delegateButton, dialog, press, publish };
}

const warningsOf = (session) => session.draft.tickets.flatMap((x) => x.warnings ?? []);
const countText = (total) => new RegExp(String.raw`\b${total}\s+(?:open\s+)?warnings?\b`, 'iu');

void test('Create asks no second question and says that no agent starts', OPTIONS, async (t) => {
  const { page, create, dialog, delegateButton, tracker, publish, starts, errors } = await board(t);
  const foot = page.locator('.pf-step');
  assert.match(await textOf(foot), /4 tickets, one pull request to main\..*No agent starts yet\./u);
  assert.equal(await delegateButton.count(), 0, 'no build before the tickets are there');
  assert.equal(await page.locator('[data-item="tile:build"]').getAttribute('aria-disabled'), 'true');
  assert.equal(await create.isEnabled(), true);
  await publish();
  assert.equal(await dialog.count(), 0);
  assert.equal(tracker.issues.size, TITLES.length + 1);
  assert.deepEqual(starts(), []);
  assert.deepEqual(errors, []);
});

void test('a publish starts nothing and moves the plan on to Build', OPTIONS, async (t) => {
  const { page, id, publish, starts, errors } = await board(t);
  await publish();
  await sleep(1000);
  assert.deepEqual(starts(), []);
  assert.equal(new URL(page.url()).hash, `#plan/${id}?tab=build&auto=on`);
  assert.deepEqual(errors, []);
});

void test('the published graph shows the parent and each ticket with number, model and status', OPTIONS, async (t) => {
  const view = await board(t);
  const { page, middle, article, row, back, publish, session, errors } = view;
  await publish();
  const { published } = await readPlan(view);
  const numberOf = (id) => published.created.find((c) => c.draftId === id).number;
  const parent = new RegExp(String.raw`#${published.parent}\b`, 'u');
  const foot = await textOf(page.locator('.pf-step'));
  assert.match(foot, parent, `the parent at the foot: ${foot}`);
  const graph = await textOf(middle.locator('.pc-foot'));
  assert.match(graph, parent, `the parent: ${graph}`);
  assert.match(graph, new RegExp(String.raw`\b${TITLES.length} tickets\b`, 'u'), `the ticket count: ${graph}`);
  const check = async (ticket_, n) => {
    const card = row(n);
    const text = await textOf(card);
    assert.ok(text.includes(TITLES[n - 1]), `the title of ${ticket_.id}: ${text}`);
    assert.match(text, new RegExp(String.raw`#${numberOf(ticket_.id)}(?!\d)`, 'u'), text);
    assert.match(text, /\btodo\b/iu, text);
    const pictured = await card.getByRole('img', { name: tierWords(ticket_.model) }).count();
    assert.ok(tierWords(ticket_.model).test(text) || pictured > 0, `the model of ${ticket_.id}: ${text}`);
    for (const blocker of ticket_.blockedBy) {
      assert.ok(text.includes(`#${numberOf(blocker)}`), `the blocker of ${ticket_.id}: ${text}`);
    }
    await card.dispatchEvent('click');
    await card.press('Enter');
    await article.getByText(`build-marker-${n}`).waitFor();
    const whole = await textOf(article);
    for (const warning of ticket_.warnings ?? []) {
      assert.ok(whole.includes(warning.text), `the warning "${warning.text}": ${whole}`);
    }
    await back();
  };
  await session.draft.tickets.reduce((done, x, i) => done.then(() => check(x, i + 1)), Promise.resolve());
  const said = await textOf(page.locator('.pf-main [data-item="warning-count"]'));
  assert.match(said, countText(warningsOf(session).length), `the warning count: ${said}`);
  assert.deepEqual(errors, []);
});

void test(
  'Start the build after the publish posts one start of the published parent and opens Execution',
  OPTIONS,
  async (t) => {
    const view = await board(t);
    const { page, publish, delegateButton, dialog, starts, errors } = view;
    await publish();
    assert.deepEqual(starts(), []);
    const { published } = await readPlan(view);
    await delegateButton.click();
    await dialog.getByText(`Delegate #${published.parent} to an orchestrator`).waitFor();
    assert.deepEqual(starts(), [], 'the start ran before the confirm');
    await dialog.getByRole('button', { name: /^Delegate(?: anyway)?$/u }).click();
    await eventually(() => starts().length > 0, 'a start is posted');
    await sleep(500);
    assert.equal(starts().length, 1);
    assert.equal(starts()[0].parent, published.parent);
    await eventually(
      () => new URL(page.url()).hash.startsWith(`#feature/${published.parent}`),
      'the run of the feature',
    );
    assert.deepEqual(errors, []);
  },
);

void test('a create that stops part way says what it made, and the retry makes only the rest', OPTIONS, async (t) => {
  const view = await board(t, { failOnce: TITLES[2] });
  const { page, press, publish, delegateButton, tracker, starts, errors } = view;
  await press();
  await page.getByText(/Created so far: #\d+/u).waitFor();
  await page.getByRole('button', { name: 'Create the missing tickets' }).waitFor();
  assert.equal(await delegateButton.count(), 0, 'no build before every ticket is there');
  await publish();
  const { published } = await readPlan(view);
  assert.equal(published.created.length, TITLES.length);
  assert.equal(tracker.issues.size, TITLES.length + 1, 'nothing is made twice');
  assert.deepEqual(starts(), []);
  assert.deepEqual(errors, []);
});

const unitPicker = (scope) =>
  scope.locator('select').filter({ has: scope.page().locator('option', { hasText: /^\s*Default/u }) });

const optionsOf = (select) =>
  select.evaluate((el) => Array.from(el.options, (o) => ({ value: o.value, text: o.textContent.trim() })));

async function valueOf(select, name) {
  let found;
  await eventually(async () => {
    const options = await optionsOf(select);
    found = options.find((o) => o.value === name || o.text === name || o.text.split(/[\s(:,—–-]+/u)[0] === name);
    return Boolean(found);
  }, `an option for ${name}`);
  return found.value;
}

async function pickUnit(scope, name) {
  const select = unitPicker(scope).first();
  const shown = await select.waitFor({ timeout: 3000 }).then(
    () => true,
    () => false,
  );
  if (!shown) {
    await scope
      .getByRole('button', { name: /^\W*edit\b/iu })
      .first()
      .click();
  }
  await select.selectOption(await valueOf(select, name));
  const save = scope.getByRole('button', { name: /^\W*save\b/iu });
  if ((await save.count()) > 0 && (await save.first().isVisible())) {
    await save.first().click();
  }
}

const built = (page, current) =>
  page.evaluate(
    async ({ units, current: unit }) => {
      const { unitSelect } = await import(
        `${new URL(document.querySelector('script[type="module"]').src).pathname.replace(/v2\/shell\/shell\.mjs$/u, '')}v2/views/plan/plan-ticket.mjs`
      );
      const el = unitSelect(units, unit);
      const select = el.matches('select') ? el : el.querySelector('select');
      return {
        element: el instanceof HTMLElement,
        options: Array.from(select.options, (o) => o.textContent.trim()),
        chosen: select.options[select.selectedIndex]?.textContent.trim(),
        all: el.outerHTML,
      };
    },
    { units: UNITS, current },
  );

void test('unitSelect offers Default and each unit, with the current one chosen and its about', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  const got = await built(page, 'zeta-unit');
  assert.equal(got.element, true);
  assert.equal(got.options.length, 3, JSON.stringify(got.options));
  assert.match(got.options[0], /^Default/u);
  assert.ok(got.options[1].startsWith('ui'), got.options[1]);
  assert.ok(got.options[2].startsWith('zeta-unit'), got.options[2]);
  assert.ok(got.chosen.startsWith('zeta-unit'), got.chosen);
  assert.ok(got.all.includes('about-zeta-marker'), `the hint: ${got.all}`);
  assert.deepEqual(errors, []);
});

void test('unitSelect with no current unit has Default chosen', OPTIONS, async (t) => {
  const { page, errors } = await open(t);
  const all = await Promise.all([null, ''].map((none) => built(page, none)));
  for (const got of all) {
    assert.match(got.chosen, /^Default/u);
  }
  assert.deepEqual(errors, []);
});

void test('the unit picked on a draft ticket is saved, and Default takes it away', OPTIONS, async (t) => {
  const view = await open(t, { units: true });
  const { middle, select, errors } = view;
  const unitOfTicket = async () => (await readPlan(view)).draft.tickets[1].unit || '';
  const saves = [];
  view.page.on('response', (response) => {
    if (response.url().endsWith('/plan/edit')) {
      saves.push(`${response.request().postData()} -> ${response.status()}`);
    }
  });
  await select(2);
  await pickUnit(middle, 'zeta-unit');
  await eventually(async () => (await unitOfTicket()) === 'zeta-unit', 'the draft has the unit');
  await eventually(async () => {
    const chosen = await unitPicker(middle)
      .first()
      .evaluate((el) => el.options[el.selectedIndex].textContent)
      .catch(() => '');
    return chosen.trim().startsWith('zeta-unit');
  }, 'the select shows the saved unit');
  await pickUnit(middle, 'Default');
  await eventually(async () => (await unitOfTicket()) === '', 'the draft has no unit').catch(async (error) => {
    const server = await unitOfTicket();
    const screen = await unitPicker(middle)
      .first()
      .evaluate((el) => `${el.options[el.selectedIndex].textContent}${el.disabled ? ', disabled' : ''}`);
    const said = await textOf(middle);
    error.message += `\nserver unit: "${server}"\nscreen: ${screen}\nsaves sent: ${saves.join(' | ')}\npage: ${said}`;
    throw error;
  });
  assert.deepEqual(errors, []);
});

void test('a reply that was read before a save does not undo the save on the screen', OPTIONS, async (t) => {
  const view = await open(t, { units: true });
  const { page, middle, select, errors } = view;
  const shown = () =>
    unitPicker(middle)
      .first()
      .evaluate((el) => (el.disabled ? '' : el.options[el.selectedIndex].textContent.trim()));
  await select(2);
  const late = Promise.withResolvers();
  let held = false;
  await page.route('**/plan?*', async (route) => {
    if (held) {
      await route.continue();
      return;
    }
    held = true;
    const response = await route.fetch();
    await late.promise;
    await route.fulfill({ response });
  });
  await eventually(async () => {
    await page.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange')));
    await sleep(200);
    return held;
  }, 'a read of the plan is in flight');
  await pickUnit(middle, 'zeta-unit');
  await eventually(async () => (await shown()).startsWith('zeta-unit'), 'the select shows the saved unit');
  const answered = page.waitForResponse((response) => /\/plan\?/u.test(response.url()));
  late.resolve();
  await (await answered).finished();
  await sleep(500);
  assert.match(await shown(), /^zeta-unit/u, 'the old reply did not undo the save');
  assert.deepEqual(errors, []);
});

void test('the card of a draft ticket names its unit only when it is not the default', OPTIONS, async (t) => {
  const view = await open(t, { units: true });
  const { middle, row, back, select, errors } = view;
  const ticketText = () =>
    middle.evaluate((el) => {
      const copy = el.cloneNode(true);
      for (const control of copy.querySelectorAll('select')) {
        control.remove();
      }
      return copy.textContent;
    });
  await select(2);
  assert.ok(!(await ticketText()).includes('zeta-unit'), 'no unit name in the ticket for the default');
  await back();
  assert.ok(!(await row(2).innerText()).includes('zeta-unit'), 'no unit name on the card for the default');
  await select(2);
  await pickUnit(middle, 'zeta-unit');
  await eventually(async () => (await readPlan(view)).draft.tickets[1].unit === 'zeta-unit', 'the draft has the unit');
  await back();
  await eventually(async () => (await row(2).innerText()).includes('zeta-unit'), 'the card names the unit');
  assert.ok(!(await row(4).innerText()).includes('zeta-unit'), 'another ticket');
  assert.deepEqual(errors, []);
});

async function visit(t, url, hash) {
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${url}/${hash}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  return { page, errors };
}

for (const [name, unit] of [
  ['ui', 'ui'],
  ['Default', ''],
]) {
  void test(`the quick ticket form sends ${name} as the unit`, OPTIONS, async (t) => {
    const { url } = await webui(t, [], { units: true });
    const { page, errors } = await visit(t, url, '#plan');
    const posted = [];
    await page.route('**/ticket/quick', (route) => {
      posted.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    });
    await page.click('[data-item="quick-open"]');
    const form = page.locator('form').filter({ has: page.locator('#quick-title') });
    await form.locator('#quick-title').fill('A quick one');
    await pickUnit(form, 'ui');
    await pickUnit(form, name);
    await form.getByRole('button', { name: 'Create ticket', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Create ticket', exact: true }).click();
    await eventually(() => posted.length > 0, 'the quick ticket is posted');
    assert.equal(posted[0].unit || '', unit);
    assert.deepEqual(errors, []);
  });
}

const EDITED_AT = '2026-11-29T10:00:00Z';
const TODO_TEXT = '## What to build\n\nbrief-marker\n\n## Test seam\n\nseam-marker';

const issueOutput = (issue) =>
  JSON.stringify({ ...issue, blockedBy: [], blocks: [], updatedAt: EDITED_AT, parent: 312 });

async function todoBrief(t, body) {
  const root = tempDir(t, 'webui-v2-plan-brief-');
  cpSync(FIXTURE, root, { recursive: true });
  addUnits(root);
  const issue = { n: 316, number: 316, title: 'Todo ticket', body, state: 'OPEN', status: 'Ready', planned: 'Tier 1' };
  const child = { ...issue, blockedBy: [], openBlockers: [], rounds: null, cost: null };
  const feature = { parent: { n: 312, number: 312, title: 'Parent' }, children: [child] };
  const dataFile = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(dataFile, 'utf8'));
  writeFileSync(dataFile, JSON.stringify({ ...data, boards: { ...data.boards, 312: feature } }));
  const run = { base: 'parent/312', tickets: { 316: { phase: 'new' } } };
  writeFileSync(path.join(root, '.claude', 'swarm', 'p312.json'), JSON.stringify(run));
  const run316 = async (argv) => {
    await sleep(0);
    const args = argv.map(String);
    if ((args[0] === 'board.mjs' && args[1] === 'issue') || args.slice(0, 3).join(' ') === 'gh issue view') {
      return { code: 0, out: issueOutput(issue) };
    }
    if (args[0] === 'board.mjs' && args[1] === 'json') {
      return { code: 0, out: JSON.stringify(feature) };
    }
    if (args.slice(0, 3).join(' ') === 'gh issue edit' && flag(args, '--body') !== undefined) {
      issue.body = flag(args, '--body');
    }
    return { code: 0, out: '' };
  };
  const home = tempDir(t, 'webui-v2-plan-brief-home-');
  const server = await startServer({ root, port: 0, exec: run316, spawn: fakeClaude([]), home });
  t.after(() => server.close());
  await server.loaded?.();
  const { page, errors } = await visit(t, server.url.replace(/\/$/u, ''), '#feature/312?sel=316');
  const box = page.locator('.ex-box');
  await box.locator('[data-part="brief"] summary').first().click();
  await box.getByText('brief-marker').first().waitFor();
  return { box, issue, errors };
}

const unitLines = (body) => body.split(/\r?\n/u).filter((l) => /^unit:/iu.test(l));

void test('picking ui in the Brief of a ticket saves "Unit: ui" in the issue text', OPTIONS, async (t) => {
  const { box, issue, errors } = await todoBrief(t, TODO_TEXT);
  await pickUnit(box, 'ui');
  await eventually(() => unitLines(issue.body).length > 0, 'the issue has a Unit: line');
  assert.deepEqual(unitLines(issue.body), ['Unit: ui']);
  assert.ok(issue.body.includes('brief-marker') && issue.body.includes('seam-marker'), issue.body);
  assert.deepEqual(errors, []);
});

void test('picking Default in the Brief of a ticket removes the "Unit:" line', OPTIONS, async (t) => {
  const { box, issue, errors } = await todoBrief(t, `${TODO_TEXT}\n\nUnit: ui`);
  await pickUnit(box, 'Default');
  await eventually(() => unitLines(issue.body).length === 0, 'the Unit: line is gone');
  assert.ok(issue.body.includes('brief-marker') && issue.body.includes('seam-marker'), issue.body);
  assert.deepEqual(errors, []);
});

void test(
  'Home, the ring and the foot of the stage say the same of a plan, and a removed one leaves',
  OPTIONS,
  async (t) => {
    const { url, id, post } = await webui(t);
    const { page, errors } = await visit(t, url, '#home');
    const plan = page.getByRole('region', { name: 'Features in planning' }).locator('.plan-row');
    await plan.filter({ hasText: 'Scope to approve' }).waitFor();
    assert.equal(await plan.getAttribute('href'), `#plan/${id}?tab=spec`);
    await plan.press('Enter');
    await page.getByRole('button', { name: 'Approve the scope' }).waitFor();
    await page.evaluate(() => {
      location.hash = '#health';
    });
    const orb = page.locator(`.orbit-orb[data-key="plan:${id}"]`);
    await orb.waitFor();
    assert.match(await orb.getAttribute('aria-label'), /Scope\. Scope to approve$/u);
    await post('/plan/delete', { id });
    await orb.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  },
);
