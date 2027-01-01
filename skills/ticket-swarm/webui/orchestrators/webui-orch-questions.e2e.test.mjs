import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { OWN_CHOICES, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { allDecisions, createRequest } from '../../runner/pause/decisions.mjs';
import { choiceFile } from '../../runner/ladder/backup.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { inboxModel } from '../inbox/webui-inbox.mjs';
import { startServer } from '../server/webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

registerStandInProvider({ mapModel: OWN_CHOICES.mapModel });

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const PARENT = 312;
const KEY = `p${PARENT}`;
const SESSION = 'sess-ask';
const QUESTION = 'Ship the graph ticket now (marker-169)?';
const PICK = 'Ship-169';
const SAFE = 'Wait-169';
const GONE = 999_999;
const COUNTDOWN = /\b(?:29|30)\s*(?:m\b|min)|\b(?:29|30):\d\d\b/u;

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
const boardFile = (root) => path.join(root, 'docs', 'agents', 'board.json');

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function writeOrchestrator(root) {
  const dir = path.join(swarmDir(root), 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = `.claude/swarm/orch/${KEY}-${SESSION}.jsonl`;
  const startedAt = new Date(Date.now() - 60e3).toISOString();
  const said = {
    type: 'assistant',
    session_id: SESSION,
    timestamp: startedAt,
    message: { role: 'assistant', content: [{ type: 'text', text: 'I need your call' }], stop_reason: 'end_turn' },
  };
  writeFileSync(path.join(root, stream), `${JSON.stringify(said)}\n`);
  const record = { parent: PARENT, pid: GONE, sessionId: SESSION, stream, startedAt };
  writeFileSync(
    path.join(dir, `${KEY}.json`),
    JSON.stringify({ ...record, provider: 'standin', model: 'opus', mode: 'orch' }),
  );
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ chats: true }));
}

const ask = (root, text = QUESTION) =>
  createRequest(swarmDir(root), {
    source: 'question',
    key: KEY,
    ticket: null,
    text,
    options: [PICK, SAFE],
    mode: 'orch',
    timeoutMin: 30,
    default: SAFE,
  });

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

async function serve(t, { question = true, text = QUESTION } = {}) {
  const root = tempDir(t, 'orch-q-');
  cpSync(FIXTURE, root, { recursive: true });
  const bin = path.join(tempDir(t, 'orch-q-bin-'), 'standin');
  writeFileSync(bin, '');
  mkdirSync(path.dirname(boardFile(root)), { recursive: true });
  const swarm = { provider: 'standin', standinBin: bin, autoMerge: false };
  writeFileSync(boardFile(root), JSON.stringify({ repo: 'acme/demo', swarm }));
  writeOrchestrator(root);
  const id = question ? ask(root, text) : null;
  const spawned = [];
  const spawn = (command, argv) => {
    spawned.push(Array.isArray(argv) ? argv.map(String) : []);
    return { pid: GONE, on: () => {}, unref: () => {}, kill: () => true };
  };
  const home = tempDir(t, 'orch-q-home-');
  const server = await startServer({ root, port: 0, exec, spawn, kill: () => {}, home });
  t.after(() => server.close());
  await server.loaded();
  const sent = () => spawned.filter((argv) => argv.some((a) => a.includes(PICK)));
  return { root, id, url: server.url.replace(/\/$/u, ''), sent };
}

async function until(check, what, ms = 20e3) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    if (await check()) {
      return;
    }
    assert.ok(Date.now() < end, what);
    await sleep(100);
  }
}

const openItems = (root) =>
  inboxModel({ asks: allDecisions(swarmDir(root), new Date()), now: new Date() }).filter((i) => i.detail === QUESTION);

async function sentOnce(s) {
  await until(() => s.sent().length > 0, 'the answer did not reach the orchestrator');
  await sleep(6000);
  assert.equal(s.sent().length, 1, 'the answer was sent more than once');
  const [argv] = s.sent();
  assert.ok(argv.includes(SESSION), argv.join(' '));
  assert.ok(
    argv.some((a) => a.includes(QUESTION)),
    argv.join(' '),
  );
}

void test('an answered question goes to the orchestrator once and leaves the Inbox', { timeout: 60e3 }, async (t) => {
  const s = await serve(t);
  const [item] = openItems(s.root);
  assert.ok(item, 'the Inbox has no item of the question');
  assert.equal(item.kind, 'question');
  assert.equal(item.fallback, SAFE);
  assert.ok(item.deadline, 'the item has no deadline');
  const answer = item.answers.find((a) => a.label === PICK);
  const post = () =>
    fetch(`${s.url}/action`, {
      method: 'POST',
      headers: { origin: s.url, 'content-type': 'application/json' },
      body: JSON.stringify(answer.action),
      signal: AbortSignal.timeout(20e3),
    });
  const first = await post();
  assert.ok(first.ok, `status ${first.status}: ${await first.text()}`);
  await until(() => openItems(s.root).length === 0, 'the item stays in the Inbox');
  const second = await post();
  assert.ok(!second.ok, 'a second answer is taken');
  await sentOnce(s);
});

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

async function later(page) {
  const popup = page.getByRole('dialog', { name: 'Question' });
  const opened = await popup.waitFor({ state: 'visible', timeout: 2000 }).then(
    () => true,
    () => false,
  );
  if (opened) {
    await popup.getByRole('button', { name: 'Later' }).click();
  }
}

async function openPage(t, s) {
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${s.url}/#feature/${PARENT}`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  if (s.id) {
    await later(page);
  }
  return { page, errors };
}

async function toTab(page) {
  await page.evaluate((n) => {
    location.hash = `#feature/${n}`;
  }, PARENT);
  const win = page.locator(`.orbit-win[data-key="${PARENT}"]`);
  if (!(await win.isVisible())) {
    await page.waitForFunction((n) => {
      const member = document.querySelector(`.orbit-member[data-key="${n}"]`);
      return member?.checkVisibility() && member.style.getPropertyValue('--born') === '1.000';
    }, PARENT);
    await page
      .getByRole('button', { name: new RegExp(`^Orchestrator #${PARENT}.*open the chat$`, 'iu') })
      .filter({ visible: true })
      .first()
      .click({ force: true });
  }
  await win.waitFor({ state: 'visible' });
  return win;
}

const cardOf = (page) => page.locator('.orbit-win .q').filter({ visible: true });
const rowOf = (page) => page.locator(`.ex-row[data-n="${PARENT}"]`);
const asked = (scope) => scope.getByText(QUESTION, { exact: false }).filter({ visible: true });
const pick = (scope) =>
  scope
    .getByRole('button', { name: new RegExp(PICK, 'u') })
    .filter({ visible: true })
    .first();

async function go(page, hash) {
  await page.evaluate((to) => {
    location.hash = to;
  }, hash);
}

async function toRow(page) {
  await go(page, '#map');
  await rowOf(page).waitFor({ state: 'visible' });
  return rowOf(page);
}

async function toInbox(page) {
  await Promise.all(
    (await page.locator('.orbit-win .orbit-close').filter({ visible: true }).all()).map((close) => close.click()),
  );
  await go(page, '#inbox');
  await page.locator('.inbox').first().waitFor({ state: 'visible' });
}

const PLACES = {
  tab: async (page) => {
    await toTab(page);
    await cardOf(page).first().waitFor({ state: 'visible' });
    return cardOf(page).first();
  },
  Inbox: async (page) => {
    await toInbox(page);
    await asked(page).first().click();
    return page.locator('.inbox-detail');
  },
};

void test(
  'an open question is a card with a countdown and an Inbox item; its line in Execution only links to it',
  OPTIONS,
  async (t) => {
    const s = await serve(t);
    const { page, errors } = await openPage(t, s);

    const card = await PLACES.tab(page);
    const text = await card.innerText();
    assert.ok(text.includes(QUESTION), text);
    assert.match(text, COUNTDOWN, 'the card has no countdown');
    assert.ok(await pick(card).isEnabled(), 'the card has no answer button');
    assert.ok((await card.getByRole('button', { name: new RegExp(SAFE, 'u') }).count()) > 0, 'the second option');

    const detail = await PLACES.Inbox(page);
    assert.ok(await pick(detail).isEnabled(), 'the Inbox item has no answer button');

    const row = await toRow(page);
    assert.equal(await asked(row).count(), 0, 'the line repeats the question');
    await row.getByRole('link', { name: 'Answer' }).click();
    await asked(page.locator('.inbox-detail')).first().waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
  },
);

for (const place of Object.keys(PLACES)) {
  void test(`an answer in the ${place} closes the question everywhere and is sent once`, OPTIONS, async (t) => {
    const s = await serve(t);
    const { page, errors } = await openPage(t, s);
    await pick(await PLACES[place](page)).click();
    await until(() => openItems(s.root).length === 0, 'the question stays open');

    const row = await toRow(page);
    await until(async () => (await row.getByRole('link', { name: 'Answer' }).count()) === 0, 'the line still asks');

    await toInbox(page);
    await until(async () => (await asked(page.locator('.inbox')).count()) === 0, 'the Inbox still asks');

    await toTab(page);
    const card = cardOf(page).first();
    await card.waitFor({ state: 'visible' });
    await until(async () => (await card.innerText()).includes(PICK), 'the card does not show the answer');
    assert.equal(await card.getByRole('button', { name: new RegExp(SAFE, 'u') }).count(), 0, 'still offers answers');

    await sentOnce(s);
    assert.deepEqual(errors, []);
  });
}

void test('an answered card folds to one line that shows the answer', OPTIONS, async (t) => {
  const s = await serve(t);
  const { page, errors } = await openPage(t, s);
  const card = await PLACES.tab(page);
  let before = null;
  await until(async () => {
    before = await card.boundingBox();
    return before !== null;
  }, 'the open card has no box');
  await pick(card).click();
  const folded = cardOf(page).first();
  let box = null;
  let text = '';
  await until(async () => {
    box = await folded.boundingBox();
    text = (await folded.innerText()).trim();
    return box?.height <= 48 && text.includes(PICK);
  }, 'the answered card did not fold to one line with the answer');
  assert.ok(box.height < before.height, 'the card did not shrink');
  assert.doesNotMatch(text, new RegExp(SAFE, 'u'), 'the folded card still lists the other option');
  assert.doesNotMatch(text, COUNTDOWN, 'the folded card still counts down');
  assert.deepEqual(errors, []);
});

const switchOf = (win, name) => win.getByRole('switch', { name }).or(win.getByRole('checkbox', { name })).first();

async function openSwitch(page, name) {
  const win = await toTab(page);
  const popover = win.locator('details.orch-settings');
  if (!(await popover.evaluate((el) => el.open))) {
    await popover.locator('summary').click();
  }
  return switchOf(win, name);
}

const readJsonFile = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

void test('the Auto merge switch of the tab head changes swarm.autoMerge', OPTIONS, async (t) => {
  const s = await serve(t, { question: false });
  const { page, errors } = await openPage(t, s);
  const box = await openSwitch(page, /auto[ -]?merge/iu);
  const saved = () => readJsonFile(boardFile(s.root))?.swarm?.autoMerge;
  assert.equal(await box.isChecked(), false);
  await box.click();
  await until(() => saved() === true, 'Auto merge was not turned on', 8000);
  await until(() => box.isChecked(), 'the switch does not show on', 8000);
  await until(() => box.isEnabled(), 'the switch is not ready for the next change', 8000);
  await until(async () => (await box.isChecked()) && saved() === true, 'the switch is not settled on', 8000);
  await box.click();
  await until(() => saved() === false, 'Auto merge was not turned off', 8000);
  assert.deepEqual(errors, []);
});

void test('the optimizer switch of the tab head changes the optimizer of the run', OPTIONS, async (t) => {
  const s = await serve(t, { question: false });
  const { page, errors } = await openPage(t, s);
  const box = await openSwitch(page, /optimi[sz]er/iu);
  const saved = () => readJsonFile(choiceFile(swarmDir(s.root), KEY))?.optimizer;
  assert.equal(await box.isChecked(), true, 'the optimizer is on by default');
  await box.click();
  await until(() => saved() === false, 'the optimizer was not turned off', 8000);
  await page.reload();
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const again = await openSwitch(page, /optimi[sz]er/iu);
  await until(async () => !(await again.isChecked()), 'the switch forgot that the optimizer is off', 8000);
  await again.click();
  await until(() => saved() === true, 'the optimizer was not turned on', 8000);
  assert.deepEqual(errors, []);
});

void test(
  'a long question is a small peek by its orb that keeps its answers in view and opens in full',
  OPTIONS,
  async (t) => {
    const long = Array.from({ length: 120 }, (_, i) => `- point ${i + 1}: **${QUESTION}** needs a decision`).join('\n');
    const s = await serve(t, { text: `## Plan\n\n${long}` });
    const browser = await chrome;
    const context = await browser.newContext({ viewport: { width: 1000, height: 560 } });
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(8e3);
    page.setDefaultNavigationTimeout(30e3);
    await page.goto(`${s.url}/#feature/${PARENT}`);
    const popup = page.getByRole('dialog', { name: 'Question' });
    await popup.waitFor({ state: 'visible' });
    const box = await popup.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 560, 'the pop-up fits the window');
    const orb = await page.locator('.orbit-orb').first().boundingBox();
    assert.equal(Math.round(orb.width), Math.round(orb.height), 'the orb of the orchestrator is stretched');
    assert.ok(box.width <= 400, 'the pop-up is small');
    assert.equal(await popup.evaluate((el) => el.matches(':modal')), false, 'the pop-up does not block the page');
    assert.ok(box.height <= 320, 'the long text is cut short');
    const options = popup.getByRole('group', { name: 'Answers' });
    const answer = options.getByRole('button', { name: new RegExp(PICK, 'u') });
    const skip = popup.getByRole('button', { name: 'Later' });
    const [answerAt, skipAt] = await Promise.all([answer.boundingBox(), skip.boundingBox()]);
    assert.ok(answerAt && answerAt.y + answerAt.height <= 560, 'the answers stay in view');
    assert.ok(skipAt && skipAt.y + skipAt.height <= 560, 'Later stays in view');
    assert.equal(await options.getByRole('button', { name: 'Later' }).count(), 0, 'later is not an answer');
    assert.match((await skip.getAttribute('class')) ?? '', /ghost/u);
    assert.doesNotMatch((await skip.getAttribute('class')) ?? '', /primary/u);
    await popup.getByRole('button', { name: 'Open' }).click();
    const win = page.locator(`.orbit-win[data-key="${PARENT}"]`);
    await win.waitFor({ state: 'visible' });
    await until(
      async () => (await win.innerText()).includes('point 120'),
      'the window does not show the whole question',
    );
    assert.equal(await popup.isVisible(), false, 'the peek stays after Open');
    await pick(win).click();
    await until(() => s.sent().length > 0, 'the answer did not reach the orchestrator');
  },
);
