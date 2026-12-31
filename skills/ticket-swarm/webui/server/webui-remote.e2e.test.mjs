import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startRemotePair } from '../../fixtures/remote-pair.mjs';
import { writeRepo, writeScene } from '../../journeys/demo.mjs';
import { launcherIn } from '../../journeys/stand-in-agent/launcher.mjs';
import { answeredIds } from '../../runner/interface-decisions.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const PHONE = { width: 390, height: 844 };
const OWNER = { login: 'pat@example.test', ip: '100.64.0.2' };
const STRANGER = { login: 'sam@example.test', ip: '100.64.0.9' };

const realRuns = [];
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  childProcess[name] = new Proxy(childProcess[name], {
    apply(target, self, args) {
      if (/tailscale(?:\.exe)?$/iu.test(String(args[0]))) {
        realRuns.push(String(args[0]));
        throw new Error('a test never runs the real tailscale');
      }
      return Reflect.apply(target, self, args);
    },
  });
}
syncBuiltinESMExports();

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

let chrome = null;
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 240e3, skip: SKIP };

after(async () => {
  await closeBrowser(await chrome?.catch(() => null));
});

async function pairOf(t, options) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-remote-'));
  const root = writeRepo(dir);
  writeScene(root, 'question');
  process.env.CLAUDE_BIN = launcherIn(path.join(tmpdir(), 'delamain-journeys-agent'));
  const pair = await startRemotePair({ root, dir, ...options });
  t.after(async () => {
    await pair.close();
    removeLater(dir);
  });
  return { ...pair, root };
}

async function pageOf(t, url, options) {
  const browser = await chrome;
  const context = await browser.newContext(options);
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForSelector('body[data-ready]');
  return { page, errors };
}

const phoneOf = ({ gate }) => ({
  viewport: PHONE,
  isMobile: true,
  hasTouch: true,
  ignoreHTTPSErrors: true,
  proxy: { server: gate },
});

async function until(find, what) {
  const end = Date.now() + 20e3;
  for await (const _ of loopWhile()) {
    if (await find()) {
      return;
    }
    assert.ok(Date.now() < end, `${what}: not within 20 s`);
    await sleep(100);
  }
}

for (const keepHost of [true, false]) {
  test(
    `from the desk to the phone and off again, with the Host ${keepHost ? 'kept' : 'rewritten'}`,
    OPTIONS,
    async (t) => {
      const pair = await pairOf(t, { tailscale: { keepHost } });
      assert.deepEqual(pair.standIn.entries(), []);

      const desk = await pageOf(t, `${pair.url}#remote`, { viewport: { width: 1280, height: 800 } });
      await desk.page.locator('.question-later').click();
      await desk.page.locator('.remote-main input').click();
      const shown = desk.page.locator('.remote-open output');
      await shown.waitFor();
      assert.equal(await shown.textContent(), pair.address);
      await desk.page.locator('.remote-open svg').first().waitFor();

      const phone = await pageOf(t, `${pair.address}#inbox`, phoneOf(pair));
      assert.equal(new URL(phone.page.url()).origin, pair.standIn.address(443));
      await desk.page.getByText('Your phone is connected').waitFor();

      await phone.page.locator('main [data-answer="A"]').click();
      await until(() => answeredIds(path.join(pair.root, '.claude', 'swarm')).size === 1, 'the answer on the PC');

      await phone.page.goto(`${pair.address}#home`);
      const box = phone.page.locator('.talk-input');
      await phone.page.locator('.pet-meet-orb').click();
      await box.fill('How do I start?');
      await box.press('Enter');
      await phone.page.locator('.talk-log .talk-you ~ .talk-say').first().waitFor();

      await phone.page.locator('#chat-new').click();
      await phone.page.getByText('The terminal is off for other devices. Turn it on at your PC.').waitFor();
      assert.equal(await phone.page.getByRole('option', { name: /^In a terminal/u }).isDisabled(), true);
      await phone.page.keyboard.press('Escape');

      await phone.page.locator('#brand-open').click();
      await phone.page.locator('.here-sheet [data-id="repo"]').click();
      await phone.page.locator('#repo-menu .repo-row', { hasText: 'recipes' }).click();
      await phone.page.waitForURL((url) => url.origin === pair.standIn.address(8443));
      await phone.page.waitForSelector('body[data-ready]');
      await phone.page.locator('.home-repo', { hasText: 'recipes' }).waitFor();

      await phone.page.goto(`${pair.otherAddress}#remote`);
      await phone.page.locator('.remote-main input').click();
      await phone.page.locator('.remote-yes').click();
      await phone.page.getByText('You can turn it on again at your PC.').waitFor();
      await assert.rejects(pair.standIn.ask(pair.otherAddress));
      await desk.page.getByText('Only this PC can open Delamain').waitFor();
      assert.deepEqual(pair.standIn.entries(), []);
      await assert.rejects(pair.standIn.ask(pair.address));
      assert.deepEqual([...desk.errors, ...phone.errors], []);
      assert.deepEqual(realRuns, []);
    },
  );

  test(
    `another login is refused on the page, the stream and an action, with the Host ${keepHost ? 'kept' : 'rewritten'}`,
    { timeout: 120e3 },
    async (t) => {
      const pair = await pairOf(t, { on: true, tailscale: { keepHost } });
      const { ask, as } = pair.standIn;
      const origin = pair.standIn.address(443);
      const act = { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{"awake":false}' };

      as(OWNER);
      assert.equal((await ask(pair.address)).status, 200);
      assert.equal((await ask(`${pair.address}remote/awake`, act)).status, 200);

      for await (const who of [STRANGER, { login: null, ip: STRANGER.ip }]) {
        as(who);
        for await (const [where, options] of [
          ['', {}],
          ['events', {}],
          ['remote/awake', act],
          ['v2/shell/shell.css', {}],
        ]) {
          const answer = await ask(`${pair.address}${where}`, options);
          assert.equal(answer.status, 403, `${who.login} on /${where}`);
          assert.doesNotMatch(answer.text, /notes|pat@/u);
        }
      }
      assert.deepEqual(realRuns, []);
    },
  );
}
