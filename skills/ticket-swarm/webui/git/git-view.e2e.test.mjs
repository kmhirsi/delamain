import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileBrowser } from '../../fixtures/file-browser.mjs';
import { gitIn } from '../../fixtures/git-repo.mjs';
import { gitScene } from '../../fixtures/git-scene.mjs';
import { loadPage } from '../../fixtures/page-load.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { startServer } from '../server/webui-server.mjs';

const { chrome, skip } = await fileBrowser();
const OPTIONS = { timeout: 120e3, skip };
const DESKTOP = { width: 1400, height: 860 };
const PHONE = { width: 390, height: 800 };
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

async function open(t, hash = '#git', viewport = DESKTOP) {
  const repo = gitScene(null);
  const server = await startServer({ root: repo.root, port: 0, exec, spawn, home: repo.home });
  const context = await (await chrome).newContext({ viewport, reducedMotion: 'reduce' });
  t.after(async () => {
    await context.close();
    await server.close();
    removeLater(repo.base);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await loadPage(t, page, `${server.url}${hash}`);
  return { ...repo, page, server };
}

const act = (page, name, arg) =>
  page.locator(`[data-act="${name}"]${arg === undefined ? '' : `[data-arg="${arg}"]`}`).first();
const mark = (page, file) => page.locator(`.g-mk[data-path="${file}"] .g-mk-dot`);
const box = (page) => page.locator('.g-fb');
const dialog = (page) => page.locator('.g-dialog');
const toast = async (page, words) => page.locator('.toasts', { hasText: words }).waitFor();
const tab = async (page, name) => page.getByRole('tab', { name }).click();

async function until(check, words) {
  const end = Date.now() + 30e3;
  const again = async () => {
    if (await check()) {
      return;
    }
    assert.ok(Date.now() < end, words);
    await sleep(100);
    await again();
  };
  await again();
}

test('changes are blocks of the map: open one, stage a block, commit it', OPTIONS, async (t) => {
  const { page, git } = await open(t);
  await mark(page, 'src/api/cart.mjs').click();
  await box(page).getByText('line three').waitFor();
  await act(box(page), 'stageHunk').click();
  await until(() => git('diff', '--cached', '--name-only').includes('src/api/cart.mjs'), 'the block is staged');
  assert.match(git('diff', 'src/api/cart.mjs'), /-line 28/u);
  assert.doesNotMatch(git('diff', 'src/api/cart.mjs'), /line three/u);
  await page.keyboard.press('Escape');
  await box(page).waitFor({ state: 'detached' });
  await page.locator('#git-message').fill('Three words');
  await page.keyboard.press('Control+Enter');
  await toast(page, 'Undo');
  assert.equal(git('log', '-1', '--format=%s'), 'Three words');
  assert.match(git('status', '--porcelain'), /^ ?M src\/api\/cart\.mjs$/mu);
});

test('Ctrl Enter right after the last letter commits, also while a file is still being staged', OPTIONS, async (t) => {
  const { page, git } = await open(t);
  await mark(page, 'src/api/cart.mjs').click();
  await page.route('**/git/act', async (route) => {
    await sleep(1500);
    await route.continue();
  });
  await act(box(page), 'stage', 'src/api/cart.mjs').click();
  await page.locator('#git-message').evaluate((field) => {
    field.value = 'Pressed early';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  });
  await toast(page, 'Undo');
  assert.equal(git('log', '-1', '--format=%s'), 'Pressed early');
  assert.match(git('show', '--name-only', '--format=', 'HEAD'), /cart\.mjs/u);
});

test('a discard says what goes, keeps a copy, and Undo brings it back', OPTIONS, async (t) => {
  const { page, text, git } = await open(t);
  const before = text('src/api/cart.mjs');
  await mark(page, 'src/api/cart.mjs').click();
  await act(box(page), 'discard', 'src/api/cart.mjs').click();
  await dialog(page).getByText('A copy is kept for 30 days').waitFor();
  await dialog(page).getByText('cart.mjs').last().waitFor();
  assert.equal(text('src/api/cart.mjs'), before);
  await act(dialog(page), 'go').click();
  await until(() => git('diff', '--name-only') === '', 'the file is as it was committed');
  await page.locator('.toasts').getByRole('button', { name: 'Undo' }).click();
  await until(() => text('src/api/cart.mjs') === before, 'the changes are back');
});

test('changing branch with changes offers three ways, and forces none', OPTIONS, async (t) => {
  const { page, git } = await open(t);
  await act(page, 'switcher').click();
  await page.locator('#git-find-menu').fill('red');
  await act(page.locator('.g-menu'), 'checkout', 'red-buttons').click();
  await dialog(page).getByText('Take them along').waitFor();
  assert.equal(git('branch', '--show-current'), 'main');
  await dialog(page).getByText('Leave them here').click();
  await until(() => git('branch', '--show-current') === 'red-buttons', 'the branch changed');
  assert.equal(git('stash', 'list').split('\n').length, 2);
  await page.locator('.g-branch', { hasText: 'red-buttons' }).waitFor();
});

test('a push asks first, and sends only after the answer', OPTIONS, async (t) => {
  const { page, git, far } = await open(t);
  const tip = () => gitIn(far, ['rev-parse', 'main']);
  const before = tip();
  await act(page, 'push').click();
  await dialog(page).getByText('Check the page').waitFor();
  assert.equal(tip(), before);
  await act(dialog(page), 'go').click();
  await until(() => tip() === git('rev-parse', 'main'), 'origin has the commit');
});

test('branches are a picture: a merge shows what it would do, two branches compare on the map', OPTIONS, async (t) => {
  const { page, git } = await open(t, '#git/branches');
  await page.locator('.g-ln-main', { hasText: 'red-buttons' }).click();
  await page.locator('.g-menu').getByText('Merge into main').click();
  await page.locator('.g-dk').getByText('1 file changed on the same lines').waitFor();
  assert.equal(git('log', '-1', '--format=%s'), 'Check the page');
  await act(page.locator('.g-dk'), 'compare').click();
  await page.locator('.g-mk[data-path="web/page.mjs"][data-st="both"]').waitFor({ state: 'attached' });
  await page.locator('.g-cmp').getByText('red-buttons', { exact: true }).waitFor();
});

test(
  'clean-up removes a folder with a link and its branch, the shared folder stays, Undo brings the branch back',
  OPTIONS,
  async (t) => {
    const { page, git, done, shared, coder } = await open(t, '#git/cleanup');
    await page.getByText('Choose the 2 safe ones').click();
    assert.equal(await page.locator('.g-cl-row', { hasText: 't9-coder' }).locator('input').count(), 0);
    await act(page, 'previewClean').click();
    await dialog(page).getByText('Take off 1 link to shared packages').waitFor();
    assert.equal(existsSync(done), true);
    await act(dialog(page), 'go').click();
    await toast(page, 'Removed 2 items');
    assert.deepEqual([existsSync(done), existsSync(coder)], [false, true]);
    assert.match(readFileSync(path.join(shared, 'left', 'index.js'), 'utf8'), /^shared/u);
    assert.equal(git('branch', '--list', 'ticket/21-coder'), '');
    await page.locator('.toasts').getByRole('button', { name: 'Undo' }).click();
    await until(() => git('branch', '--list', 'ticket/21-coder') !== '', 'the branch is back');
  },
);

test('where an agent works, the page shows its files and offers no change', OPTIONS, async (t) => {
  const { page } = await open(t, '#git/repos');
  await page.locator('.g-rp-tree', { hasText: 't9-coder' }).locator('[data-act="place"]').first().click();
  await mark(page, 'src/api/card.mjs').click();
  await box(page).getByText('card').first().waitFor();
  assert.equal(
    await page.locator('.g-page :is([data-act="commit"], [data-act="stage"], [data-act="discard"])').count(),
    0,
  );
  await page.getByText('The coder of #9 works here').first().waitFor();
});

test('the small panel commits from another view, and a file in it opens the map', OPTIONS, async (t) => {
  const { page, git } = await open(t, '#insights');
  await page.locator('#status-git').click();
  const panel = page.locator('#git-quick');
  await panel.locator('#git-message').fill('From the side');
  await act(panel, 'commit', '').click();
  await until(() => git('log', '-1', '--format=%s') === 'From the side', 'the commit is made');
  await panel.locator('[data-act="file"][data-arg*="items.mjs"]').waitFor({ state: 'detached' });
  await panel.locator('[data-act="file"]').first().click();
  await page.locator('#view .g-fb').waitFor();
  assert.equal(new URL(page.url()).hash, '#git');
  assert.equal(await panel.count(), 0);
});

test('the keys work: next file, close, the list, and the address keeps the tab', OPTIONS, async (t) => {
  const { page } = await open(t);
  await mark(page, 'src/api/cart.mjs').waitFor();
  await page.locator('.g-mp').focus();
  await page.keyboard.press('n');
  await box(page).waitFor();
  await page.keyboard.press('Escape');
  await box(page).waitFor({ state: 'detached' });
  await page.keyboard.press('l');
  await page.locator('.g-dw').waitFor();
  await tab(page, /^History/u);
  await page.locator('.g-commit-line', { hasText: 'Red buttons' }).click();
  await page.locator('.g-mk[data-path="web/page.mjs"]').waitFor({ state: 'attached' });
  await page.reload();
  await page.locator('.g-commit-line').first().waitFor();
  assert.equal(new URL(page.url()).hash, '#git/history');
});

test(
  'on the phone: a mark opens a sheet, the commit is under the thumb, nothing is wider than the screen',
  OPTIONS,
  async (t) => {
    const { page, git } = await open(t, '#git', PHONE);
    await mark(page, 'src/api/gift.mjs').click();
    await act(box(page), 'stage', 'src/api/gift.mjs').click();
    await until(() => git('diff', '--cached', '--name-only').includes('gift.mjs'), 'the file is staged');
    await act(box(page), 'closeBox').click();
    await act(page, 'tray', '1').click();
    await page.locator('#git-message').fill('From the phone');
    await act(page.locator('.g-cc'), 'commit', '').click();
    await until(() => git('log', '-1', '--format=%s') === 'From the phone', 'the commit is made');
    const tooWide = async ([name, ...rest], found = []) => {
      if (name === undefined) {
        return found;
      }
      await tab(page, name);
      await page.locator(`.g-in[data-tab="${name.source.slice(1).toLowerCase().replace('-', '')}"]`).waitFor();
      const wide = await page.evaluate(() =>
        Math.max(document.scrollingElement.scrollWidth, document.querySelector('#view').scrollWidth),
      );
      return tooWide(rest, wide > PHONE.width ? [...found, `${name.source} ${wide}`] : found);
    };
    assert.deepEqual(await tooWide([/^Branches/u, /^Repos/u, /^History/u, /^Stashes/u, /^Kept/u, /^Clean-up/u]), []);
  },
);
