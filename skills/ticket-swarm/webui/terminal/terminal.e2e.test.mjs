import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startServer } from '../server/webui-server.mjs';
import { terminalSettings } from './terminal-access.mjs';
import { terminalHost } from './terminal-host.mjs';
import { findProfiles } from './terminal-profiles.mjs';

let browser = null;
after(() => closeBrowser(browser));

if (process.platform === 'darwin') {
  process.env.SHELL = '/bin/zsh';
}

const FAILING = { powershell: "node -e 'process.exit(3)'", cmd: 'cmd /c exit 3' };

function repo(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'terminal-e2e-'));
  t.after(() => removeLater(base));
  const [root, home] = [path.join(base, 'shop'), path.join(base, 'home')];
  mkdirSync(path.join(root, 'folder one'), { recursive: true });
  mkdirSync(home);
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'shop', scripts: { hello: 'node -v' } }));
  execFileSync('git', ['init', '-q', '-b', 'trunk'], { cwd: root });
  return { root, home };
}

async function until(find, what) {
  for await (const wait of Array.from({ length: 1200 }, () => 25)) {
    const found = find();
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error(`${what} did not come.`);
}

for (const profile of await findProfiles()) {
  test(`${profile.name}: prompt, exit code, folder, branch and completion with the real shell`, async (t) => {
    const { root, home } = repo(t);
    const host = terminalHost({
      root,
      home,
      settings: terminalSettings(home),
      pairs: { count: () => 1 },
      recheck: () => null,
      profiles: async () => [profile],
    });
    t.after(host.close);
    const heard = [];
    const client = { id: 'test', remote: false, send: (message) => heard.push(message) };
    host.join(client);
    const say = (message) => host.take(client, message);
    await say({ t: 'open', size: { cols: 100, rows: 30 }, ask: 1 });
    const { id } = (await until(() => heard.find((one) => one.t === 'opened'), 'The terminal')).terminal;
    const atPrompt = () => heard.findLast((one) => one.t === 'state')?.terminal.phase === 'prompt';
    if (profile.kind === 'plain') {
      if (profile.id === 'bash') {
        const out = path.join(root, 'folder one', 'out.txt');
        await say({ t: 'in', id, d: 'cd "folder one" && echo basic > out.txt\r' });
        await until(() => existsSync(out) && readFileSync(out, 'utf8') === 'basic\n', 'The file of the basic shell');
      }
      return;
    }
    await until(atPrompt, 'The prompt');
    await say({ t: 'show', id, size: { cols: 100, rows: 30 } });
    const run = async (line) => {
      const before = heard.length;
      await say({ t: 'in', id, d: `${line}\r` });
      const { command } = await until(() => heard.slice(before).find((one) => one.t === 'ran'), line);
      await until(atPrompt, 'The next prompt');
      return command;
    };
    const failed = await run(FAILING[profile.kind] ?? '(exit 3)');
    assert.equal(failed.code, profile.kind === 'cmd' ? null : 3);
    await run('cd "folder one"');
    const now = heard.findLast((one) => one.t === 'state').terminal;
    assert.match(now.cwd, /folder one$/u);
    assert.equal(now.branch, 'trunk');
    await run('cd ..');
    await say({ t: 'in', id, d: 'npm run he' });
    await say({ t: 'complete', id, line: 'npm run he', ask: 2 });
    const { items } = await until(() => heard.find((one) => one.t === 'completions' && !one.more), 'The list');
    assert.equal(items[0].text, 'hello');
  });
}

const ended = (page) =>
  page
    .locator('.tm-mark:is([data-tone="good"], [data-tone="unknown"])')
    .first()
    .waitFor()
    .catch(async (cause) => {
      const shown = await page.evaluate(() => ({
        marks: [...document.querySelectorAll('.tm-mark')].map((el) => [el.dataset.tone, el.title]),
        rows: [...document.querySelectorAll('.xterm-rows > div')].map((el) => el.textContent.trim()).filter(Boolean),
        focus: document.activeElement?.className,
        asking: Boolean(document.querySelector('.tm-body[data-asking]')),
      }));
      throw new Error(`No command has ended. The terminal: ${JSON.stringify(shown)}`, { cause });
    });

test('the page: pairing by the link, a command, Tab, a split, and the same terminals after a reload', async (t) => {
  const { root, home } = repo(t);
  const server = await startServer({ root, home, port: 0 });
  t.after(server.close);
  browser ??= await launchBrowser();
  const page = await browser.newPage();
  t.after(() => page.close());
  let prompts = 0;
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(String(payload));
      prompts += message.t === 'state' && message.terminal.phase === 'prompt' ? 1 : 0;
    }),
  );
  await page.goto(server.url);
  await page.locator('#terminal-open').click();
  await page.getByText('Allow this browser once').waitFor();
  const codeFile = path.join(home, '.claude', 'swarm', 'terminal', `code-${new URL(server.url).port}.txt`);
  assert.equal(existsSync(codeFile), true);
  await page.getByRole('textbox', { name: 'Code' }).fill(readFileSync(codeFile, 'utf8'));
  await page.getByRole('button', { name: 'Allow this browser' }).click();
  await page.locator('.tm-branch', { hasText: 'trunk' }).waitFor();
  const type = async (text) => page.keyboard.type(text, { delay: 15 });
  await page.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
  await page.waitForTimeout(1500);
  await type('npm r');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => !document.querySelector('.tm-body[data-asking]'));
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  const before = prompts;
  await page.keyboard.press('Control+c');
  await until(() => prompts > before, 'The prompt after the stopped line');
  await type('git --version');
  await page.keyboard.press('Enter');
  await ended(page);
  assert.equal(await page.locator('.tm-mark[data-tone="running"]').count(), 0, 'the stopped line is no command');
  await page.keyboard.press('Control+Shift+KeyD');
  await page.waitForFunction(() => document.querySelectorAll('.tm-pane .xterm-screen').length === 2);
  await page.locator('.tm-tab').dblclick();
  await page.locator('.tm-rename').fill('Build');
  await page.keyboard.press('Enter');
  await page.locator('.tm-tab-name', { hasText: 'Build' }).waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.tm-pane .xterm-screen').length === 2);
  await ended(page);
  assert.equal(await page.locator('.tm-tab-name').textContent(), 'Build');
});

test('a page of another origin gets no terminal, and its script sees only a closed socket', async (t) => {
  const { root, home } = repo(t);
  const server = await startServer({ root, home, port: 0 });
  t.after(server.close);
  browser ??= await launchBrowser();
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto('data:text/html,<title>Another site</title>');
  const seen = await page.evaluate(
    (url) =>
      new Promise((resolve) => {
        const socket = new WebSocket(url, ['delamain-terminal', `key.${'0'.repeat(64)}`]);
        socket.addEventListener('open', () => resolve('open'));
        socket.addEventListener('close', ({ code }) => resolve(code));
      }),
    `${server.url.replace('http', 'ws')}terminal/socket`,
  );
  assert.equal(seen, 1006);
});
