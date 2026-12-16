// A draft ticket read in the Plan view (SPEC 5.5): the preview row, the middle column and "From the spec".
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** The words the UI shows for the tier of `model`: `Tier 3`, or `T3` in a mini badge; the UI never names the model. */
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
      // Seven acceptance items give this ticket a warning.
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

/** A `spawn` that starts no process. Each plan turn plays the next recorded stream. */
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
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

const UNITS = [
  { name: 'ui', about: 'about-ui-marker', when: 'when-ui-marker' },
  { name: 'zeta-unit', about: 'about-zeta-marker', when: 'when-zeta-marker' },
];

/** Gives the repo at `root` a pipeline with the units of `UNITS`. */
function addUnits(root) {
  const dir = path.join(root, 'docs', 'agents');
  mkdirSync(dir, { recursive: true });
  const profiles = Object.fromEntries(UNITS.map(({ name, about, when }) => [name, { about, when }]));
  writeFileSync(path.join(dir, 'pipeline.json'), JSON.stringify({ ...DEFAULT_PIPELINE, profiles }));
}

/**
 * The Delegate dialog confirms only on a Provider that can start: gives Claude Code a CLI and the skills of the
 * Web UI, on a machine that has neither too.
 */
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

/** A server with one plan session that has a draft of four tickets. */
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
    // Create commits the contract to parent/<n> from the default branch (SPEC 5.12).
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

/**
 * Gives the session an impact whose items all check and signs Story and Code through the route, as the owner does
 * on the rail (SPEC 5.12): the tickets are behind the gate until every part is signed.
 */
async function signAll({ id, home, post }) {
  const file = path.join(home, '.claude', 'swarm-plan', `${id}.json`);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, impact: leanImpact() }));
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
 * The page of the session in its Tickets step. A draft not yet on the board opens in the sign-off rail (SPEC 5.12),
 * which shows no ticket; once every part is signed the gate opens the Tickets step: the preview, the ticket and Create.
 * `middle` is the second of its three columns. With `unsigned` the parts stay unsigned and the page stays on the rail.
 */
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
  const preview = page.getByText('Ticket preview');
  await page.locator('.pf').waitFor();
  assert.equal(await preview.count(), 0, 'no ticket shows before the gate');
  if (!unsigned) {
    await page.locator('[data-item="gate-create"]').click();
    await preview.waitFor();
  }
  const middle = page.locator('#view > div > *').nth(1);
  /** The preview row of ticket `n`: the preview is the last column. */
  const row = (n) =>
    page
      .getByRole('listitem')
      .filter({ has: page.getByText(TITLES[n - 1], { exact: true }) })
      .last();
  const select = async (n) => {
    await row(n)
      .getByText(TITLES[n - 1], { exact: true })
      .click();
    await middle.getByText(`build-marker-${n}`).waitFor();
  };
  return { page, middle, row, select, errors, session, url, id, served };
}

/** The visible text on one line. */
const textOf = async (locator) => {
  const text = await locator.innerText();
  return text.replaceAll(/\s+/gu, ' ');
};

/** True when the row, or an element directly in it, shows a solid blue border. */
const blueBorder = (row) =>
  row.evaluate((li) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    return [li, ...li.children].some((el) => {
      const style = getComputedStyle(el);
      if (style.borderTopStyle !== 'solid' || Number.parseFloat(style.borderTopWidth) === 0) {
        return false;
      }
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = style.borderTopColor;
      canvas.fillRect(0, 0, 1, 1);
      const [r, , b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return a > 128 && b > r + 40;
    });
  });

const TREE_HELP = /Each node is one decision/u;

void test('with a draft, the middle column shows a ticket and not the design tree', OPTIONS, async (t) => {
  const { page, middle, errors } = await open(t);
  await middle
    .getByText(/build-marker-\d/u)
    .first()
    .waitFor();
  assert.equal(await page.getByText(TREE_HELP).isVisible(), false);
  assert.deepEqual(errors, []);
});

void test(
  'the tickets stay behind the gate until every part is signed, then the gate opens them',
  OPTIONS,
  async (t) => {
    const { page, served, errors } = await open(t, { unsigned: true });
    const preview = page.getByText('Ticket preview');
    // One part after the other: each click redraws the page the next one reads.
    const look = async (part) => {
      const button = page.locator(`[data-item="part:${part}"]`);
      if ((await button.count()) > 0) {
        await button.click();
        await page.locator('.pf').waitFor();
        assert.equal(await preview.count(), 0, `no ticket on the ${part} part`);
        assert.equal(await page.getByRole('button', { name: /^drop/iu }).count(), 0, `no Drop on the ${part} part`);
      }
    };
    await ['interview', 'story', 'code'].reduce((done, part) => done.then(() => look(part)), Promise.resolve());
    assert.equal(await page.locator('[data-item="gate"]').count(), 1, 'the gate is shut');
    assert.equal(await page.locator('[data-item="gate-create"]').count(), 0);
    await signAll(served);
    await page.reload();
    await page.waitForSelector('body[data-ready]', { state: 'attached' });
    await page.locator('[data-item="gate-create"]').click();
    await preview.waitFor();
    await page.getByText(TITLES[0], { exact: true }).first().waitFor();
    const create = page.getByRole('button', { name: /^create .*on the board/iu }).first();
    assert.equal(await create.isEnabled(), true, 'Create is on in the Tickets step');
    assert.deepEqual(errors, []);
  },
);

void test('a click on a preview row selects it with a solid blue border', OPTIONS, async (t) => {
  const { row, select, errors } = await open(t);
  await select(2);
  assert.equal(await blueBorder(row(2)), true, 'the selected row');
  assert.equal(await blueBorder(row(4)), false, 'another row');
  await select(4);
  assert.equal(await blueBorder(row(4)), true, 'the new selected row');
  assert.equal(await blueBorder(row(2)), false, 'the row selected before');
  assert.deepEqual(errors, []);
});

void test('the selected ticket shows title, model, blockers, what it blocks and warnings', OPTIONS, async (t) => {
  const { middle, select, session, errors } = await open(t);
  await select(2);
  const text = await textOf(middle);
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

void test('the toggle switches between the design tree and the selected ticket', OPTIONS, async (t) => {
  const { page, middle, select, errors } = await open(t);
  await select(2);
  const name = { name: 'Design tree', exact: true };
  const tree = page.getByRole('button', name).or(page.getByRole('tab', name));
  await tree.click();
  await page.getByText(TREE_HELP).waitFor();
  assert.equal(await middle.getByText('build-marker-2').isVisible(), false, 'the ticket is gone');
  // The view reads the session again: the choice of the tree stays.
  await page.waitForTimeout(1500);
  assert.equal(await page.getByText(TREE_HELP).isVisible(), true, 'the tree stays');
  // The other control of the toggle shows the selected ticket again.
  await tree.locator('xpath=..').locator('button, [role="tab"]').filter({ hasNotText: 'Design tree' }).click();
  await middle.getByText('build-marker-2').waitFor();
  assert.equal(await page.getByText(TREE_HELP).isVisible(), false, 'the tree is gone');
  assert.deepEqual(errors, []);
});

/** The preview row with the title `title`. */
const rowTitled = (page, title) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByText(title, { exact: true }) })
    .last();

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

void test('a saved title edit is stored and its row shows "edited by you"', OPTIONS, async (t) => {
  const view = await open(t);
  const { page, middle, select, errors } = view;
  await select(2);
  await editButton(middle).click();
  await middle.getByRole('textbox', { name: /title/iu }).fill('Bravo renamed by me');
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/edit'));
  await middle.getByRole('button', { name: /^save/iu }).click();
  await posted;
  const row = rowTitled(page, 'Bravo renamed by me');
  await row.getByText('edited by you').waitFor();
  assert.equal(await rowTitled(page, TITLES[3]).getByText('edited by you').count(), 0, 'another row');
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
  const form = page.locator('.plan-quick');
  await form.locator('#quick-title').fill('Change the webui');
  await form.locator('#quick-body').fill('Change the webui.');
  // The warnings come after typing stops (a short debounce).
  const warning = form.getByText('No test seam');
  await warning.waitFor();
  const field = await form.locator('#quick-body').boundingBox();
  const shown = await warning.boundingBox();
  assert.ok(field && shown, 'the text box and the warning are drawn');
  assert.ok(shown.y >= field.y + field.height, 'the warning is under the text box');
  assert.equal(await form.getByRole('button', { name: 'Fix', exact: true }).count(), 0, 'there is no Fix button');
  assert.deepEqual(errors, []);
});

// --- ask for a change ---

/** The change box: the answer box after the last round. */
const changeBox = (page) =>
  page
    .getByRole('textbox', { name: /change/iu })
    .or(page.getByPlaceholder(/change/iu))
    .first();

void test('the change box shows the target pill: whole draft, then the ticket', OPTIONS, async (t) => {
  const { page, select, errors } = await open(t);
  const box = changeBox(page);
  await box.waitFor();
  await page.getByText('Whole draft', { exact: true }).first().waitFor();
  // The smallest element around the box that holds the pill.
  const holder = await box.evaluateHandle((el) => {
    let node = el;
    while (node && !node.textContent.includes('Whole draft')) {
      node = node.parentElement;
    }
    return node;
  });
  await select(2);
  const end = Date.now() + 5000;
  let text = '';
  for await (const _ of loopWhile(() => Date.now() < end)) {
    text = await holder.evaluate((node) => node?.innerText ?? '');
    if (text.includes(TITLES[1]) && !text.includes('Whole draft')) {
      break;
    }
    await sleep(50);
  }
  assert.ok(text.includes(TITLES[1]), `the pill names the selected ticket: ${text}`);
  assert.ok(!text.includes('Whole draft'), `the pill is not "Whole draft": ${text}`);
  assert.deepEqual(errors, []);
});

/** Ask the session for a change of the whole draft before the page opens. */
const askChange = async ({ url, id }) => {
  const response = await fetch(`${url}/plan/change`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ id, comment: 'merge-marker 1 and 2' }),
    signal: AbortSignal.timeout(10e3),
  });
  assert.equal(response.status, 200, await response.text());
};

void test('a change shows in the conversation as a round titled "Change: <comment>"', OPTIONS, async (t) => {
  const { page, errors } = await open(t, { extra: [DRAFT], before: askChange });
  await page.getByText('Change: merge-marker 1 and 2').first().waitFor();
  assert.equal(await changeBox(page).isVisible(), true, 'the change box stays after the round');
  assert.deepEqual(errors, []);
});

// --- Fix ---

/** The draft with ticket 2 small enough: its warning is gone. */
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

/** Click Fix on the warning of ticket 2 and wait for the suggestion. */
async function fixTwo({ page, middle, select }) {
  await select(2);
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/fix'));
  await middle.getByRole('button', { name: 'Fix', exact: true }).first().click();
  const request = await posted;
  await keepIn(middle).waitFor();
  return request.postDataJSON();
}

const eventually = async (check, what) => {
  const end = Date.now() + 5000;
  for await (const _ of loopWhile()) {
    if (await check()) {
      return;
    }
    assert.ok(Date.now() < end, what);
    await sleep(50);
  }
};

void test('Fix shows a suggestion with Keep and Discard in the ticket and its row', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { middle, row, errors, id } = view;
  assert.deepEqual(await fixTwo(view), { id, ticket: 't2' });
  assert.equal(await discardIn(middle).isVisible(), true);
  assert.ok((await textOf(middle)).includes('fixed-marker'), 'the suggestion shows');
  await keepIn(row(2)).waitFor();
  assert.equal(await discardIn(row(2)).isVisible(), true);
  assert.equal(await row(4).getByRole('button', { name: /^keep/iu }).count(), 0, 'another row');
  const saved = await ticket2(view);
  assert.ok(saved.body.includes('seam-marker-2'), 'nothing is applied on its own');
  assert.deepEqual(errors, []);
});

void test('Keep in the ticket view applies the suggestion', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { middle, errors } = view;
  await fixTwo(view);
  await keepIn(middle).click();
  await eventually(async () => (await ticket2(view)).body.includes('fixed-marker'), 'the suggestion is applied');
  await eventually(async () => (await middle.getByRole('button', { name: /^keep/iu }).count()) === 0, 'Keep is gone');
  assert.ok(!(await ticket2(view)).suggestion);
  assert.deepEqual(errors, []);
});

void test('Discard in the preview row drops the suggestion', OPTIONS, async (t) => {
  const view = await open(t, { extra: [FIXED] });
  const { row, errors } = view;
  await fixTwo(view);
  await discardIn(row(2)).click();
  await eventually(async () => !(await ticket2(view)).suggestion, 'the suggestion is gone');
  assert.ok((await ticket2(view)).body.includes('seam-marker-2'), 'the ticket stays');
  await eventually(async () => (await row(2).getByRole('button', { name: /^keep/iu }).count()) === 0, 'Keep is gone');
  assert.deepEqual(errors, []);
});

void test('Fix all asks to fix each ticket', OPTIONS, async (t) => {
  const { page, id, errors } = await open(t, { extra: [FIXED] });
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/plan/fix'));
  await page
    .getByRole('button', { name: /^fix all/iu })
    .first()
    .click();
  const body = (await posted).postDataJSON();
  assert.equal(body.id, id);
  assert.ok(!body.ticket, 'no ticket');
  await page.getByRole('button', { name: /^keep/iu }).first().waitFor();
  assert.deepEqual(errors, []);
});

void test('the create button shows the warning count and stays on', OPTIONS, async (t) => {
  const { page, session, errors } = await open(t);
  const total = session.draft.tickets.reduce((n, x) => n + x.warnings.length, 0);
  assert.ok(total > 0, 'the draft has a warning');
  const create = page.getByRole('button', { name: /^create .*on the board/iu });
  await create.waitFor();
  // The count is in the button or next to it.
  const near = await textOf(create.locator('xpath=..'));
  assert.match(near, new RegExp(String.raw`\b${total}\s+(?:open\s+)?warnings?\b`, 'iu'));
  assert.equal(await create.isEnabled(), true, 'warnings never block');
  assert.deepEqual(errors, []);
});

/** A draft whose ticket 4 has an empty Test seam section between two others. */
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
  // The change turn brings the draft with the empty seam.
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

// --- create on the board, then delegate ---

const REPO = 'kodawari-gh/pipeline-city';
const FIRST_NUMBER = 501;
const DB = 900_000;

/** The value after `flag`, or of `flag=value`; undefined when the flag is absent. */
function flag(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) : args[at + 1];
}

const numberIn = (text) => Number(/(?<n>\d+)\/?$/u.exec(String(text))?.groups.n);

/**
 * A tracker in memory behind `exec`: it makes issues and their links. `failOnce` is the title of an issue
 * whose first create fails.
 */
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

/** The page of a draft over a fake tracker. `actions` holds each `/action` body; none reaches the server. */
async function board(t, options) {
  const view = await open(t, { tracker: fakeTracker(options) });
  const actions = [];
  await view.page.route('**/action', (route) => {
    actions.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  const { page } = view;
  const create = page.getByRole('button', { name: /^create .*(?:on the board|missing)/iu }).first();
  const delegateButton = page.locator('#view').getByRole('button', { name: 'Delegate', exact: true });
  const dialog = page.getByRole('dialog');
  const confirm = async () => {
    await create.click();
    await dialog.getByRole('button', { name: 'Create on the board', exact: true }).click();
  };
  const publish = async () => {
    await confirm();
    await eventually(async () => (await readPlan(view)).published?.complete === true, 'the draft is published');
    await eventually(async () => (await delegateButton.count()) > 0 && delegateButton.isEnabled(), 'Delegate is on');
  };
  const starts = () => actions.filter((a) => a.action === 'start');
  const column = page.locator('#view > div > *').nth(2);
  return { ...view, actions, starts, create, delegateButton, dialog, confirm, publish, column };
}

const warningsOf = (session) => session.draft.tickets.flatMap((x) => x.warnings ?? []);
const countText = (total) => new RegExp(String.raw`\b${total}\s+(?:open\s+)?warnings?\b`, 'iu');

void test('the confirm dialog says it does not start the swarm and lists each ticket', OPTIONS, async (t) => {
  const { create, dialog, session, errors } = await board(t);
  await create.click();
  await dialog.getByText('Create on the board?').waitFor();
  const text = await textOf(dialog);
  assert.match(text, /(?:\bnot\b|n[’']t\b|\bnothing\b)[^.]{0,30}\bstart|\bwithout starting\b/iu, text);
  assert.doesNotMatch(text, /then starts the swarm/iu);
  for (const title of TITLES) {
    assert.ok(text.includes(title), `${title}: ${text}`);
  }
  assert.ok(text.includes(`Blocked by: ${TITLES[0]}`), `the blockers: ${text}`);
  for (const warning of warningsOf(session)) {
    assert.ok(text.includes(warning.text), `the warning "${warning.text}": ${text}`);
  }
  const models = await dialog.getByRole('img', { name: tierWords('tier3') }).count();
  assert.ok(models > 0 || tierWords('tier3').test(text), 'the model of each ticket');
  assert.equal(await dialog.getByRole('button', { name: 'Create on the board', exact: true }).count(), 1);
  assert.equal(await dialog.getByRole('button', { name: /create and start/iu }).count(), 0);
  assert.deepEqual(errors, []);
});

void test('Delegate is beside Create and off before the draft is published', OPTIONS, async (t) => {
  const { create, delegateButton, starts, errors } = await board(t);
  await create.waitFor();
  await delegateButton.waitFor();
  assert.equal(await delegateButton.isDisabled(), true);
  assert.equal(await create.isEnabled(), true);
  const a = await create.boundingBox();
  const b = await delegateButton.boundingBox();
  assert.ok(Math.abs(a.y - b.y) < 80, `beside Create: ${JSON.stringify([a, b])}`);
  assert.deepEqual(starts(), []);
  assert.deepEqual(errors, []);
});

void test('a publish starts nothing and stays on the Plan view', OPTIONS, async (t) => {
  const { page, id, publish, starts, errors } = await board(t);
  await publish();
  // Time for a late start or a late move to another view.
  await sleep(1000);
  assert.deepEqual(starts(), []);
  assert.equal(new URL(page.url()).hash, `#plan/${id}`);
  assert.deepEqual(errors, []);
});

void test('the published list shows the parent and each ticket with number, model and status', OPTIONS, async (t) => {
  const view = await board(t);
  const { column, publish, session, delegateButton, errors } = view;
  await publish();
  const { published } = await readPlan(view);
  const text = await textOf(column);
  assert.match(text, new RegExp(String.raw`#${published.parent}\b`, 'u'), `the parent: ${text}`);
  assert.ok(text.includes('Save the board layout'), `the parent title: ${text}`);

  const items = column.getByRole('listitem');
  const rows = await Promise.all((await items.all()).map(async (item) => ({ item, text: await textOf(item) })));
  // The row of a ticket names its own title before the title of any other, such as a blocker.
  const own = (title) =>
    rows.find((r) => {
      const at = TITLES.map((x) => r.text.indexOf(x)).filter((i) => i !== -1);
      return at.length > 0 && Math.min(...at) === r.text.indexOf(title);
    });
  const pictured = await Promise.all(
    session.draft.tickets.map(async (ticket_, i) => {
      const found = own(TITLES[i]);
      return found ? found.item.getByRole('img', { name: tierWords(ticket_.model) }).count() : 0;
    }),
  );
  for (const [i, ticket_] of session.draft.tickets.entries()) {
    const number = published.created.find((c) => c.draftId === ticket_.id).number;
    const found = own(TITLES[i]);
    assert.ok(found, `a row for ${TITLES[i]}: ${text}`);
    assert.match(found.text, new RegExp(String.raw`#${number}\b`, 'u'), found.text);
    assert.match(found.text, /\btodo\b/iu, found.text);
    const model = tierWords(ticket_.model);
    assert.ok(model.test(found.text) || pictured[i] > 0, found.text);
    for (const blocker of ticket_.blockedBy) {
      const n = published.created.find((c) => c.draftId === blocker).number;
      const title = session.draft.tickets.find((x) => x.id === blocker).title;
      const rest = found.text.replace(new RegExp(String.raw`#${number}\b`, 'u'), '');
      assert.ok(rest.includes(title) || rest.includes(`#${n}`), `the blocker of ${TITLES[i]}: ${found.text}`);
    }
    for (const warning of ticket_.warnings ?? []) {
      assert.ok(found.text.includes(warning.text), `the warning "${warning.text}": ${found.text}`);
    }
  }
  const near = await textOf(delegateButton.locator('xpath=../..'));
  assert.match(near, countText(warningsOf(session).length), `the warning count: ${near}`);
  assert.deepEqual(errors, []);
});

void test('Delegate after the publish posts one start of the published parent', OPTIONS, async (t) => {
  const view = await board(t);
  const { publish, delegateButton, dialog, starts, errors } = view;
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
  assert.deepEqual(errors, []);
});

void test('"Open the Map" goes to the Map', OPTIONS, async (t) => {
  const { page, publish, starts, errors } = await board(t);
  await publish();
  await page.locator('#view').getByRole('link', { name: 'Open the Map' }).click();
  await eventually(() => new URL(page.url()).hash === '#map', 'the Map');
  assert.deepEqual(starts(), []);
  assert.deepEqual(errors, []);
});

void test('a create that stops part way keeps Delegate off until the retry', OPTIONS, async (t) => {
  const view = await board(t, { failOnce: TITLES[2] });
  const { page, confirm, publish, delegateButton, starts, errors } = view;
  await confirm();
  await page.getByText(/Created so far: #\d+/u).waitFor();
  await delegateButton.waitFor();
  assert.equal(await delegateButton.isDisabled(), true);
  await publish();
  const { published } = await readPlan(view);
  assert.equal(published.created.length, TITLES.length);
  assert.deepEqual(starts(), []);
  assert.deepEqual(errors, []);
});

// --- the unit picker ---

/** The unit select of `scope`: the one with a "Default" option. */
const unitPicker = (scope) =>
  scope.locator('select').filter({ has: scope.page().locator('option', { hasText: /^\s*Default/u }) });

const optionsOf = (select) =>
  select.evaluate((el) => Array.from(el.options, (o) => ({ value: o.value, text: o.textContent.trim() })));

/** The value of the option of unit `name`; `Default` for none. Waits until the units are there. */
async function valueOf(select, name) {
  let found;
  await eventually(async () => {
    const options = await optionsOf(select);
    found = options.find((o) => o.value === name || o.text === name || o.text.split(/[\s(:,—–-]+/u)[0] === name);
    return Boolean(found);
  }, `an option for ${name}`);
  return found.value;
}

/** Picks unit `name` in `scope`, behind Edit and before Save where the view has them. */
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

/** What `unitSelect(units, current)` builds in the page. */
const built = (page, current) =>
  page.evaluate(
    async ({ units, current: unit }) => {
      const { unitSelect } = await import('/v2/views/plan/plan-ticket.mjs');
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
  await eventually(async () => (await unitOfTicket()) === '', 'the draft has no unit');
  assert.deepEqual(errors, []);
});

void test('the card of a draft ticket names its unit only when it is not the default', OPTIONS, async (t) => {
  const { middle, row, select, errors } = await open(t, { units: true });
  // The text of the row and of the ticket, without what a select lists.
  const shown = async () => {
    const ticketText = await middle.evaluate((el) => {
      const copy = el.cloneNode(true);
      for (const control of copy.querySelectorAll('select')) {
        control.remove();
      }
      return copy.textContent;
    });
    return `${await row(2).innerText()} ${ticketText}`;
  };
  await select(2);
  assert.ok(!(await shown()).includes('zeta-unit'), 'no unit name for the default');
  await pickUnit(middle, 'zeta-unit');
  await eventually(async () => (await shown()).includes('zeta-unit'), 'the card names the unit');
  assert.ok(!(await row(4).innerText()).includes('zeta-unit'), 'another ticket');
  assert.deepEqual(errors, []);
});

/** A page at `hash` on `url`, with its page errors. */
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

/** What a read of `issue` prints. */
const issueOutput = (issue) =>
  JSON.stringify({ ...issue, blockedBy: [], blocks: [], updatedAt: EDITED_AT, parent: 312 });

/**
 * The Brief tab of the Todo ticket 316, over a tracker in memory that keeps the text of the issue.
 * `issue.body` is that text.
 */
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
  const inspector = page.locator('#inspector');
  await inspector.getByRole('tab', { name: 'Brief' }).click();
  await inspector.getByText('brief-marker').first().waitFor();
  return { inspector, issue, errors };
}

const unitLines = (body) => body.split(/\r?\n/u).filter((l) => /^unit:/iu.test(l));

void test('picking ui in the Brief tab saves "Unit: ui" in the issue text', OPTIONS, async (t) => {
  const { inspector, issue, errors } = await todoBrief(t, TODO_TEXT);
  await pickUnit(inspector, 'ui');
  await eventually(() => unitLines(issue.body).length > 0, 'the issue has a Unit: line');
  assert.deepEqual(unitLines(issue.body), ['Unit: ui']);
  assert.ok(issue.body.includes('brief-marker') && issue.body.includes('seam-marker'), issue.body);
  assert.deepEqual(errors, []);
});

void test('picking Default in the Brief tab removes the "Unit:" line', OPTIONS, async (t) => {
  const { inspector, issue, errors } = await todoBrief(t, `${TODO_TEXT}\n\nUnit: ui`);
  await pickUnit(inspector, 'Default');
  await eventually(() => unitLines(issue.body).length === 0, 'the Unit: line is gone');
  assert.ok(issue.body.includes('brief-marker') && issue.body.includes('seam-marker'), issue.body);
  assert.deepEqual(errors, []);
});
