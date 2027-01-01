import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 800 };

const OLD_SAID = 'Wave one is planned for the shell';
const NEW_SAID = 'The graph ticket needs a second look';
const LINK_316 = 'a[href="#feature/312?sel=316"]';

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function streamOf({ session, day, said, ticket, usd }) {
  const at = (minute) => `2026-11-${day}T10:0${minute}:00.000Z`;
  const line = (type, minute, rest) => ({ type, session_id: session, timestamp: at(minute), ...rest });
  const assistant = (minute, content, stop) =>
    line('assistant', minute, { message: { role: 'assistant', content, stop_reason: stop } });
  const input = { command: `gh issue edit ${ticket} --add-label held`, description: `Hold #${ticket}` };
  return [
    line('user', 0, { message: { role: 'user', content: '/orchestrate-parent 312 --provider claude' } }),
    assistant(1, [{ type: 'text', text: said }], 'tool_use'),
    assistant(2, [{ type: 'tool_use', id: `call-${session}`, name: 'Bash', input }], 'tool_use'),
    line('user', 3, {
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `call-${session}`, content: 'ok' }] },
    }),
    line('result', 4, { subtype: 'success', result: 'Done for now', total_cost_usd: usd }),
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join('');
}

const SESSIONS = [
  { session: 'sess-old', day: '20', said: OLD_SAID, ticket: 313, usd: 1.25 },
  { session: 'sess-new', day: '28', said: NEW_SAID, ticket: 316, usd: 0.5 },
];

function writeOrchestrator(root, { chats }) {
  const swarm = path.join(root, '.claude', 'swarm');
  const dir = path.join(swarm, 'orch');
  mkdirSync(dir, { recursive: true });
  const [old, last] = SESSIONS.map((s) => {
    const stream = `.claude/swarm/orch/p312-${s.session}.jsonl`;
    writeFileSync(path.join(root, stream), streamOf(s));
    return { sessionId: s.session, stream, startedAt: `2026-11-${s.day}T10:00:00.000Z`, provider: 'claude' };
  });
  const record = { parent: 312, pid: 999_999, model: 'opus', mode: 'orch', ...last, earlier: [old] };
  writeFileSync(path.join(dir, 'p312.json'), JSON.stringify(record));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ chats }));
  for (const s of SESSIONS) {
    const spent = {
      t: `2026-11-${s.day}T10:04:00.000Z`,
      key: 'p312',
      parent: 312,
      role: 'orchestrator',
      model: 'opus',
      provider: 'claude',
      sessionId: s.session,
      costUsd: s.usd,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    };
    appendFileSync(path.join(swarm, 'usage.jsonl'), `${JSON.stringify(spent)}\n`);
  }
}

function closeParent(root) {
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const board = data.features.find((f) => f.parent.n === 312);
  Object.assign(board.parent, { state: 'CLOSED', status: 'Done', closedAt: '2026-11-29T10:00:00.000Z' });
  for (const child of board.children) {
    Object.assign(child, { state: 'CLOSED', status: 'Done' });
  }
  writeFileSync(file, JSON.stringify(data));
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

async function open(t, { chats = true, closed = false, viewport = DESKTOP } = {}) {
  const root = tempDir(t, 'webui-orch-feed-');
  cpSync(FIXTURE, root, { recursive: true });
  writeOrchestrator(root, { chats });
  if (closed) {
    closeParent(root);
  }
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-orch-feed-home-') });
  t.after(() => server.close());
  await server.loaded();
  chrome ??= launchBrowser();
  const browser = await chrome;
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  page.setDefaultNavigationTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url.replace(/\/$/u, '')}/#feature/312?tab=orch`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const inspector = page.locator('.orbit-win[data-key="312"]');
  await inspector.waitFor({ state: 'visible' });
  await inspector.locator(LINK_316).first().waitFor({ state: 'visible' });
  return { page, inspector, errors };
}

const filter = (inspector, name) => {
  const exact = { name, exact: true };
  return inspector
    .getByRole('button', exact)
    .or(inspector.getByRole('radio', exact))
    .or(inspector.getByRole('tab', exact))
    .first();
};

const shows = (inspector, text) => inspector.getByText(text, { exact: false }).filter({ visible: true }).count();

async function expandOld(inspector) {
  await inspector.getByText('$1.25', { exact: false }).first().click();
  await inspector.locator('a[href="#feature/312?sel=313"]').first().waitFor({ state: 'visible' });
}

void test('the tab shows each session with its spend, the older one collapsed', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t);
  assert.ok((await shows(inspector, '$1.25')) > 0, 'the spend of the older session');
  assert.ok((await shows(inspector, '$0.50')) > 0, 'the spend of the latest session');
  assert.ok((await shows(inspector, NEW_SAID)) > 0, 'the latest session is open');
  assert.equal(await shows(inspector, OLD_SAID), 0, 'the older session is collapsed');
  await expandOld(inspector);
  assert.ok((await shows(inspector, OLD_SAID)) > 0, 'the older session opens');
  const text = await inspector.innerText();
  assert.ok(text.indexOf(OLD_SAID) < text.indexOf(NEW_SAID), 'the sessions are in order');
  assert.deepEqual(errors, []);
});

void test('the filter Actions shows only actions, Messages only messages, All both', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t);
  const link = inspector.locator(LINK_316).filter({ visible: true });

  await filter(inspector, 'Actions').click();
  assert.equal(await shows(inspector, NEW_SAID), 0, 'Actions has no message');
  assert.ok((await link.count()) > 0, 'Actions has the action');

  await filter(inspector, 'Messages').click();
  assert.ok((await shows(inspector, NEW_SAID)) > 0, 'Messages has the message');
  assert.equal(await link.count(), 0, 'Messages has no action');

  await filter(inspector, 'All').click();
  assert.ok((await shows(inspector, NEW_SAID)) > 0, 'All has the message');
  assert.ok((await link.count()) > 0, 'All has the action');
  assert.deepEqual(errors, []);
});

void test('the link of an action row opens the node of its ticket', OPTIONS, async (t) => {
  const { page, inspector, errors } = await open(t);
  await inspector.locator(LINK_316).first().click();
  await page.waitForFunction(() => location.hash === '#feature/312?sel=316');
  assert.deepEqual(errors, []);
});

void test('with chats off the feed has only the actions and the spend', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t, { chats: false });
  assert.ok((await shows(inspector, '$0.50')) > 0, 'the spend of the latest session');
  assert.ok((await shows(inspector, '$1.25')) > 0, 'the spend of the older session');
  assert.ok((await inspector.locator(LINK_316).count()) > 0, 'the action shows');
  await expandOld(inspector);
  const html = await inspector.innerHTML();
  for (const said of [OLD_SAID, NEW_SAID, 'Done for now']) {
    assert.ok(!html.includes(said), `no message text: ${said}`);
  }
  assert.deepEqual(errors, []);
});

void test('after the parent is closed the tab still opens and shows the feed', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t, { closed: true });
  assert.ok((await shows(inspector, NEW_SAID)) > 0, 'the message shows');
  assert.ok((await shows(inspector, '$0.50')) > 0, 'the spend shows');
  assert.deepEqual(errors, []);
});

void test('on a phone the window is a sheet at the bottom, its head above the feed', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t, { viewport: PHONE });
  const sheet = await inspector.boundingBox();
  assert.ok(sheet.width >= PHONE.width - 2, `the sheet is ${sheet.width} px wide`);
  assert.ok(sheet.y + sheet.height >= PHONE.height - 2, 'the sheet rests on the bottom edge');
  const head = await inspector.locator('.orbit-win-top').boundingBox();
  const first = await inspector.getByText('$0.50', { exact: false }).first().boundingBox();
  assert.ok(head.y + head.height <= first.y + 1, 'the head is above the feed');
  assert.deepEqual(errors, []);
});

void test('the head of the window and the chip of the feed say the same of the orchestrator', OPTIONS, async (t) => {
  const { inspector, errors } = await open(t);
  const chip = (await inspector.locator('.orch-status').first().innerText()).trim();
  assert.ok(chip.length > 0, 'the chip says something');
  const title = await inspector.locator('.orbit-win-sub').first().innerText();
  assert.ok(title.includes(chip), `the head says "${title}", the chip "${chip}"`);
  assert.deepEqual(errors, []);
});
