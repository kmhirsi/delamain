import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 800 };
const SESSION = 'sess-live';
const GONE = 999_999;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

const NOW = () => new Date().toISOString();
const line = (event) => `${JSON.stringify({ session_id: SESSION, timestamp: NOW(), ...event })}\n`;
const said = (text) =>
  line({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'tool_use' },
  });
const RESULT = line({ type: 'result', subtype: 'success', result: 'done', total_cost_usd: 0.1 });
const delta = (text) =>
  line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });

function writeOrchestrator(root, { chats = true, busy = true, alive = true, provider = 'claude', extra = '' } = {}) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = '.claude/swarm/orch/p312-live.jsonl';
  const prompt = line({ type: 'user', message: { role: 'user', content: '/orchestrate-parent 312' } });
  writeFileSync(path.join(root, stream), prompt + said('Watching the runner of #312.') + extra + (busy ? '' : RESULT));
  writeFileSync(`${path.join(root, stream)}.in.jsonl`, '');
  const record = { parent: 312, pid: alive ? process.pid : GONE, model: 'opus', mode: 'orch', provider };
  writeFileSync(
    path.join(dir, 'p312.json'),
    JSON.stringify({ ...record, sessionId: SESSION, stream, startedAt: NOW() }),
  );
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ chats }));
  return {
    stream: path.join(root, stream),
    inbox: () =>
      readFileSync(`${path.join(root, stream)}.in.jsonl`, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
  };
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

async function until(check, what, ms = 15e3) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    if (await check()) {
      return;
    }
    assert.ok(Date.now() < end, what);
    await sleep(100);
  }
}

async function open(t, options = {}) {
  const { viewport = DESKTOP, closed = false, ...fake } = options;
  const root = tempDir(t, 'webui-orch-chat-');
  cpSync(FIXTURE, root, { recursive: true });
  const orch = writeOrchestrator(root, fake);
  if (closed) {
    closeParent(root);
  }
  const server = await startServer({ root, port: 0, exec, spawn, home: tempDir(t, 'webui-orch-chat-home-') });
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
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/orch')) {
      posts.push(request.postDataJSON());
    }
  });
  await page.goto(`${server.url.replace(/\/$/u, '')}/#feature/312?tab=orch`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const win = page.locator('.orbit-win[data-key="312"]');
  await (
    fake.chats === false ? win.locator('.orch-status') : win.getByText('Watching the runner of #312.').first()
  ).waitFor({ state: 'visible' });
  const box = win.getByRole('textbox', { name: 'Message the orchestrator' });
  return { page, win, body: win.locator('.orbit-win-body'), box, errors, posts, ...orch, root };
}

const sent = (posts, action) => posts.filter((p) => p.action === action);
const words = (inbox) =>
  inbox.filter((m) => m.type === 'user').map((m) => m.message.content.find((c) => c.type === 'text')?.text);

void test(
  'the owner can type and send while the orchestrator works; the message shows at once as pending',
  OPTIONS,
  async (t) => {
    const s = await open(t);
    await s.page.route('**/orch', async (route) => {
      if (route.request().method() === 'POST') {
        await sleep(900);
      }
      await route.continue();
    });
    assert.match((await s.box.getAttribute('placeholder')) ?? '', /take.* into account/iu);
    assert.equal(await s.box.isEnabled(), true, 'the box is open while the turn runs');
    await s.box.fill('Hold the graph ticket first');
    await s.box.press('Enter');
    const bubble = s.win.locator('.orch-msg.you.pending');
    const pending = await s.page.waitForFunction(
      () => document.querySelector('.orbit-win .orch-msg.you.pending')?.textContent,
    );
    assert.match(String(await pending.jsonValue()), /Hold the graph ticket first/u);
    assert.equal(await s.box.inputValue(), '', 'the box is empty after the send');
    await until(() => words(s.inbox()).includes('Hold the graph ticket first'), 'the message did not reach the inbox');
    await bubble.waitFor({ state: 'detached' });
    const own = s.win.locator('.orch-msg.you:not(.pending)', { hasText: 'Hold the graph ticket first' });
    await own.waitFor({ state: 'visible' });
    assert.equal(await own.count(), 1, 'the message shows once');
    assert.deepEqual(s.errors, []);
  },
);

void test('Shift+Enter writes a new line and Enter sends', OPTIONS, async (t) => {
  const s = await open(t);
  await s.box.fill('first');
  await s.box.press('Shift+Enter');
  await s.box.pressSequentially('second');
  assert.equal(await s.box.inputValue(), 'first\nsecond');
  assert.equal(sent(s.posts, 'send').length, 0, 'Shift+Enter did not send');
  await s.box.press('Enter');
  await until(() => words(s.inbox()).includes('first\nsecond'), 'the two lines were not sent as one message');
});

void test('Stop turn interrupts only while the turn runs', OPTIONS, async (t) => {
  const s = await open(t);
  const stop = s.win.getByRole('button', { name: 'Stop turn' });
  await stop.waitFor({ state: 'visible' });
  await stop.click();
  await until(() => s.inbox().some((m) => m.request?.subtype === 'interrupt'), 'no interrupt line in the inbox');
  assert.equal(sent(s.posts, 'interrupt').length, 1);
  appendFileSync(s.stream, RESULT);
  await stop.waitFor({ state: 'detached' });
  assert.equal(await s.win.locator('.orch-status[data-status="waiting"]').count(), 1, 'the chip says it waits');
  assert.equal(sent(s.posts, 'interrupt').length, 1);
  assert.deepEqual(s.errors, []);
});

void test('the status chip follows the turn: working, then waiting', OPTIONS, async (t) => {
  const s = await open(t, { busy: false });
  const chip = s.win.locator('.orch-status');
  await chip.filter({ hasText: /waiting/u }).waitFor({ state: 'visible' });
  assert.equal(await s.win.getByRole('button', { name: 'Stop turn' }).count(), 0, 'no Stop while it waits');
  appendFileSync(s.stream, line({ type: 'user', message: { role: 'user', content: 'a new request' } }));
  await chip.filter({ hasText: /working/u }).waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: 'Stop turn' }).waitFor({ state: 'visible' });
});

void test('the permission mode toggle shows the mode and posts a change', OPTIONS, async (t) => {
  const s = await open(t);
  const radio = (name) => s.win.getByRole('radio', { name, exact: true });
  await radio('Auto').waitFor({ state: 'visible' });
  assert.equal(await radio('Auto').getAttribute('aria-checked'), 'true', 'the current mode is on');
  await radio('Edits').click();
  await until(
    () => s.inbox().some((m) => m.request?.subtype === 'set_permission_mode' && m.request.mode === 'acceptEdits'),
    'the mode line did not reach the inbox',
  );
  assert.deepEqual(
    sent(s.posts, 'mode').map((p) => p.mode),
    ['acceptEdits'],
  );
  await until(async () => (await radio('Edits').getAttribute('aria-checked')) === 'true', 'the toggle did not move');
  assert.equal(await radio('Auto').getAttribute('aria-checked'), 'false');
});

async function paste(box, { name = 'shot.png', type = 'image/png', data = PNG } = {}) {
  await box.evaluate(
    (el, file) => {
      const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    },
    { name, type, data },
  );
}

void test('a pasted image shows as a thumbnail and goes as base64; it can be removed', OPTIONS, async (t) => {
  const s = await open(t);
  await paste(s.box, { name: 'drop.png' });
  const thumb = s.win.locator('.orch-thumb');
  await thumb.waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: /Remove drop.png/u }).click();
  assert.equal(await thumb.count(), 0, 'the thumbnail is removed');
  await paste(s.box);
  await thumb.waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: 'Send' }).click();
  await until(() => s.inbox().some((m) => JSON.stringify(m).includes(PNG)), 'the image did not reach the inbox');
  const [post] = sent(s.posts, 'send');
  assert.deepEqual(post.images, [{ mediaType: 'image/png', data: PNG }]);
  assert.equal(await thumb.count(), 0, 'the thumbnail leaves the composer');
  assert.deepEqual(s.errors, []);
});

void test('the composer takes at most five images and only the types that the server takes', OPTIONS, async (t) => {
  const s = await open(t);
  await Promise.all(Array.from({ length: 6 }, (_, i) => paste(s.box, { name: `n${i}.png` })));
  await until(async () => (await s.win.locator('.orch-thumb').count()) === 5, 'five thumbnails');
  await s.win.getByText(/at most 5 images/iu).waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: /Remove n0.png/u }).click();
  await paste(s.box, { name: 'x.svg', type: 'image/svg+xml' });
  await s.win.getByText(/PNG, JPEG, GIF and WebP/u).waitFor({ state: 'visible' });
  assert.equal(await s.win.locator('.orch-thumb').count(), 4, 'the refused type did not join');
});

void test('the orchestrator text is Markdown, and raw HTML in it never runs', OPTIONS, async (t) => {
  const hostile = [
    'Done: **bold** and `code`',
    '',
    '- first item',
    '- second item',
    '',
    '<img src=x onerror="window.pwned = 1">',
    '<script>window.pwned = 2</script>',
    '[bad](javascript:window.pwned=3)',
  ].join('\n');
  const s = await open(t, { extra: said(hostile) });
  const md = s.win.locator('.orch-md', { hasText: 'Done:' });
  await md.waitFor({ state: 'visible' });
  assert.equal(await md.locator('strong').innerText(), 'bold');
  assert.equal(await md.locator('code').first().innerText(), 'code');
  assert.equal(await md.locator('li').count(), 2);
  assert.equal(await md.locator('img, script').count(), 0, 'no raw HTML element');
  assert.equal(await md.locator('a[href^="javascript:"]').count(), 0, 'no script link');
  assert.equal(await s.page.evaluate(() => window.pwned), undefined, 'nothing ran');
  assert.deepEqual(s.errors, []);
});

void test('the owner message is a bubble on the right; plain text stays text', OPTIONS, async (t) => {
  const mine = line({ type: 'user', message: { role: 'user', content: 'use **no** markup <b>here</b>' } });
  const s = await open(t, { extra: mine });
  const bubble = s.win.locator('.orch-msg.you .orch-bubble', { hasText: 'use **no** markup' });
  await bubble.waitFor({ state: 'visible' });
  assert.equal(await bubble.locator('b, strong').count(), 0, 'the text is not rendered');
  assert.match(await bubble.innerText(), /<b>here<\/b>/u);
  const box = await bubble.boundingBox();
  const sheet = await s.win.boundingBox();
  assert.ok(box.x + box.width > sheet.x + sheet.width * 0.6, 'the bubble is on the right');
});

void test('the text of the turn streams, then the whole message takes its place', OPTIONS, async (t) => {
  const s = await open(t);
  appendFileSync(s.stream, delta('Checking the '));
  appendFileSync(s.stream, delta('runner now'));
  const streaming = s.win.locator('.orch-msg.streaming');
  await streaming.waitFor({ state: 'visible' });
  assert.match(await streaming.innerText(), /Checking the runner now/u);
  appendFileSync(s.stream, said('Checking the runner now'));
  await streaming.waitFor({ state: 'detached' });
  await s.win.locator('.orch-msg.bot:not(.streaming)', { hasText: 'Checking the runner now' }).waitFor();
  assert.equal(await s.win.locator('.orch-working').count(), 1, 'the working line stays while it works');
});

void test('the composer keeps its focus, caret and draft when the feed draws again', OPTIONS, async (t) => {
  const s = await open(t);
  await s.box.click();
  await s.box.fill('half a thought');
  await s.box.evaluate((el) => el.setSelectionRange(4, 4));
  appendFileSync(s.stream, said('A second look at the graph'));
  await s.win.getByText('A second look at the graph').waitFor({ state: 'visible' });
  await sleep(2500);
  const state = await s.box.evaluate((el) => ({
    focused: document.activeElement === el,
    value: el.value,
    caret: [el.selectionStart, el.selectionEnd],
  }));
  assert.deepEqual(state, { focused: true, value: 'half a thought', caret: [4, 4] });
  await s.page.keyboard.type('X');
  assert.equal(await s.box.inputValue(), 'halfX a thought', 'typing goes on at the caret');
});

void test('the feed follows the end until the owner scrolls up, then a pill brings them back', OPTIONS, async (t) => {
  const many = Array.from({ length: 40 }, (_, i) => said(`Step number ${i}`)).join('');
  const s = await open(t, { extra: many, viewport: { width: 1440, height: 700 } });
  const gap = () => s.body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await s.win.getByText('Step number 39').waitFor({ state: 'visible' });
  assert.ok((await gap()) < 100, `the feed is at its end (${await gap()} px)`);
  appendFileSync(s.stream, said('Step number 40'));
  await s.win.getByText('Step number 40').waitFor({ state: 'visible' });
  assert.ok((await gap()) < 100, 'it followed the new row');
  await s.body.evaluate((el) => {
    el.scrollTop = 0;
  });
  const pill = s.win.getByRole('button', { name: /Jump to latest/u });
  await pill.waitFor({ state: 'visible' });
  appendFileSync(s.stream, said('Step number 41'));
  await s.win.locator('.orch-msg', { hasText: 'Step number 41' }).waitFor({ state: 'attached' });
  assert.ok((await s.body.evaluate((el) => el.scrollTop)) < 50, 'the feed stayed where the owner is');
  await pill.click();
  await until(async () => (await gap()) < 100, 'the pill did not bring the owner to the end');
  await pill.waitFor({ state: 'hidden' });
});

void test('a dead orchestrator shows Bring back and sending brings it back first', OPTIONS, async (t) => {
  const s = await open(t, { alive: false });
  await s.win.locator('.orch-status[data-status="dead"]').waitFor({ state: 'visible' });
  const back = s.win.getByRole('button', { name: 'Bring back' });
  await back.waitFor({ state: 'visible' });
  assert.equal(await s.win.getByRole('button', { name: 'Stop turn' }).count(), 0);
  await s.win.getByText(/brings it back with your message/u).waitFor({ state: 'visible' });
  await s.box.fill('pick it up again');
  await s.box.press('Enter');
  await until(() => sent(s.posts, 'bring-back').length === 1, 'sending did not bring it back');
  await s.win.locator('.orch-msg.you.pending[data-status="failed"]').waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: 'Edit' }).click();
  assert.equal(await s.box.inputValue(), 'pick it up again', 'Edit puts the message back in the composer');
  await back.click();
  await until(() => sent(s.posts, 'bring-back').length === 2, 'the button did not post');
});

void test('with the chats off the composer is a note that turns them on', OPTIONS, async (t) => {
  const s = await open(t, { chats: false });
  await s.win.getByText('Orchestrator chats are off.').waitFor({ state: 'visible' });
  assert.equal(await s.box.count(), 0, 'no composer');
  await s.win.getByRole('button', { name: 'Show orchestrator chats' }).waitFor({ state: 'visible' });
});

void test('after the feature shipped the composer is closed with a reason', OPTIONS, async (t) => {
  const s = await open(t, { closed: true });
  await s.win.getByText(/feature is over/u).waitFor({ state: 'visible' });
  assert.equal(await s.box.isDisabled(), true);
  assert.equal(await s.win.getByRole('button', { name: 'Send' }).isDisabled(), true);
});

void test('End asks first, and the Settings popover holds the switches', OPTIONS, async (t) => {
  const s = await open(t);
  assert.equal(await s.win.getByRole('switch', { name: /auto merge/iu }).isVisible(), false, 'closed');
  await s.win.locator('details.orch-settings summary').click();
  await s.win.getByRole('switch', { name: /auto merge/iu }).waitFor({ state: 'visible' });
  await s.win.getByRole('switch', { name: /optimizer/iu }).waitFor({ state: 'visible' });
  await s.win.getByRole('button', { name: 'End the orchestrator' }).click();
  const dialog = s.page.getByRole('dialog', { name: 'Stop the orchestrator' });
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(sent(s.posts, 'stop').length, 0, 'Cancel stops nothing');
});

void test('on a phone the composer is at the bottom of the sheet', OPTIONS, async (t) => {
  const s = await open(t, { viewport: PHONE });
  const sheet = await s.win.boundingBox();
  const at = await s.box.boundingBox();
  assert.ok(sheet.y + sheet.height - (at.y + at.height) < 90, 'the box is at the bottom of the sheet');
  assert.ok(at.width > 150, `the box is ${at.width} px wide`);
  const page = await s.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(page, true, 'no sideways scroll');
});

void test('on a desktop the chat is a window beside its orb, and the orb opens and closes it', OPTIONS, async (t) => {
  const s = await open(t);
  const win = await s.win.boundingBox();
  const view = s.page.viewportSize();
  assert.equal(await s.win.evaluate((el) => getComputedStyle(el).position), 'fixed', 'the chat floats');
  assert.ok(win.x >= 0 && win.x + win.width <= view.width && win.y + win.height <= view.height, 'inside the window');
  const past = await s.body.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(past <= 0, `the chat window does not scroll sideways (${past}px)`);
  const orb = s.page.getByRole('button', { name: /^Orchestrator #312.*Open the chat$/u });
  await s.page.waitForFunction(
    () => document.querySelector('.orbit-member[data-key="312"]')?.style.getPropertyValue('--born') === '1.000',
  );
  const at = await orb.boundingBox();
  const near = Math.min(Math.abs(win.x - (at.x + at.width)), Math.abs(at.x - (win.x + win.width)));
  assert.ok(near < 40, `the window sits beside its orb (${near}px)`);
  assert.equal(await s.win.getAttribute('data-tail'), win.x > at.x ? 'left' : 'right', 'its tail points at the orb');
  await s.win.getByRole('button', { name: 'Close Orchestrator #312' }).click();
  await s.box.waitFor({ state: 'detached' });
  await orb.click({ force: true });
  await s.box.waitFor({ state: 'visible' });
  await orb.click({ force: true });
  await s.box.waitFor({ state: 'detached' });
  await s.page.evaluate(() => {
    location.hash = '#map';
  });
  await s.page.locator('.ex-row[data-n="312"]').waitFor({ state: 'visible' });
  await orb.click({ force: true });
  await s.box.waitFor({ state: 'visible' });
  assert.match(s.page.url(), /#map$/u, 'Execution stays the page under the window');
  assert.deepEqual(s.errors, []);
});

void test('on a phone the composer and Send stay above the keyboard', OPTIONS, async (t) => {
  const { page, win, box, errors } = await open(t, { viewport: { width: 390, height: 800 } });
  await box.click();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await sleep(400);
  for await (const part of [box, win.getByRole('button', { name: 'Send' })]) {
    const { y, height } = await part.boundingBox();
    assert.ok(y >= 0 && y + height <= 400, `from ${y} to ${y + height}`);
  }
  assert.deepEqual(errors, []);
});
