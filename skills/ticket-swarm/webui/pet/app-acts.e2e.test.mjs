import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { gitIn } from '../../fixtures/git-repo.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { chatAgent, planWalk } from '../../fixtures/plan-walk.mjs';

const OPTIONS = { timeout: 120e3, skip: await skipReason() };
const act = (hears, input, tool = 'do') => ({ hears, calls: [[tool, input, 'ok']], says: 'It waits for you.' });
const replies = [
  act(/start a branch/u, { action: 'create_branch', name: 'try/folder', asked: true }),
  act(/ticket #412/u, { action: 'push', asked: false, from: 'ticket #412' }),
  act(/^push it/iu, { action: 'push', asked: true }),
  act(/ship it/u, { action: 'push', asked: true }),
  act(/take me/u, { action: 'open_view', view: 'agents', asked: true }),
  act(
    /make it a feature/iu,
    {
      title: 'One folder for the notes',
      summary: 'Bring the files together.',
      files: ['src/app.js'],
      findings: ['scattered:Pages/Notes page'],
    },
    'plan_feature',
  ),
];

let browser = null;
after(() => closeBrowser(browser));

async function open(t) {
  const walk = await planWalk({ chat: chatAgent({ replies }) });
  t.after(walk.close);
  browser ??= await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${walk.url}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.locator('.pet-orb').first().click();
  const say = async (text) => {
    const field = page.locator('.pet-panel .ck-input');
    await field.fill(text);
    await field.press('Enter');
  };
  const git = (...args) => gitIn(walk.root, args);
  return { ...walk, page, errors, say, git, card: (name) => page.getByRole('group', { name }) };
}

test('a branch is made on the press, and undone on the next', OPTIONS, async (t) => {
  const { page, say, git, card, errors } = await open(t);
  const now = () => String(git('branch', '--show-current')).trim();
  const before = now();
  await say('And start a branch for a quick try');
  const ask = card('Create a branch and go to it');
  assert.match(
    await ask.textContent(),
    new RegExp(`try/folder.*from ${before}, in this folder.*You can undo this`, 'su'),
  );
  assert.equal(now(), before, 'nothing is done before the press');
  await ask.getByRole('button', { name: 'Create it' }).click();
  await page.getByText('Created try/folder. You are on it.').waitFor();
  assert.equal(now(), 'try/folder');
  await page.locator('.pet-panel').getByRole('button', { name: 'Undo' }).click();
  await page.locator('.talk-draft-line[data-state="yes"]').filter({ hasNotText: 'Created' }).waitFor();
  assert.equal(now(), before);
  assert.deepEqual(errors, []);
});

test(
  'a push that the owner did not ask for is red and says so; no is no, and a yes pushes once',
  OPTIONS,
  async (t) => {
    const { page, say, git, card, home } = await open(t);
    const far = path.join(home, 'far.git');
    git('init', '--bare', '-q', far);
    git('remote', 'add', 'origin', far);
    const branch = String(git('branch', '--show-current')).trim();
    const there = () => existsSync(path.join(far, 'refs', 'heads', ...branch.split('/')));
    const title = `Publish ${branch} on origin`;

    await say('What does ticket #412 still need?');
    const red = card(title);
    assert.match(
      await red.textContent(),
      /You did not ask for this\. Delamain offered it after it read ticket #412\. It leaves this PC, and there is no undo/u,
    );
    assert.notEqual(await red.getAttribute('data-risk'), null);
    await red.getByRole('button', { name: 'No' }).click();
    await page.getByText('Not done, as you chose').waitFor();
    assert.equal(there(), false);

    await say('ship it');
    const second = card(title);
    assert.match(await second.textContent(), /Your last messages do not name this/u);
    await second.getByRole('button', { name: 'No' }).click();
    await second.waitFor({ state: 'detached' });

    await say('Push it');
    const asked = card(title);
    await asked.waitFor();
    assert.equal(await asked.getAttribute('data-risk'), null);
    await asked.getByRole('button', { name: 'Push' }).click();
    await page.getByText(`Published ${branch} on origin.`).waitFor();
    assert.equal(there(), true);
    assert.equal(await page.locator('.pet-panel').getByRole('button', { name: 'Undo' }).count(), 0);
  },
);

test('a commit made after the card appeared is not pushed by it', OPTIONS, async (t) => {
  const { page, say, git, card, home, root } = await open(t);
  const far = path.join(home, 'far.git');
  git('init', '--bare', '-q', far);
  git('remote', 'add', 'origin', far);
  await say('Push it');
  const ask = card(/^Publish/u);
  await ask.waitFor();
  writeFileSync(path.join(root, 'late.txt'), 'late');
  git('add', 'late.txt');
  git('commit', '-q', '-m', 'late');
  await ask.getByRole('button', { name: 'Push' }).click();
  await page.getByText('The repo changed. Look again.').waitFor();
  assert.equal(String(git('ls-remote', far)).trim(), '');
});

test('a view opens at once when asked, and the chat goes along', OPTIONS, async (t) => {
  const { page, say } = await open(t);
  await say('take me to the agents');
  await page.waitForURL(/#agents$/u);
  await page.getByText('Delamain opened Agents').waitFor();
  assert.ok(await page.locator('.pet-panel').getByText('take me to the agents').first().isVisible());
});

test('a talk becomes a feature: planned with the chat, or edited first', OPTIONS, async (t) => {
  const { page, say, card, heard, errors } = await open(t);
  await say('Those files should live in one folder. Make it a feature.');
  const ask = card('Plan this as a feature');
  assert.match(await ask.textContent(), /One folder for the notes.*This chat.*app\.js.*1 finding.*go along/su);
  await ask.getByRole('button', { name: 'Edit' }).click();
  await page.waitForURL(/#plan/u);
  assert.match(await page.locator('#plan-idea').inputValue(), /^One folder for the notes\n\nBring the files together/u);
  await page.getByText('The chat with Delamain').waitFor();

  await page.goBack();
  await ask.getByRole('button', { name: 'Start planning' }).click();
  await page.waitForURL(/#plan\/.+/u);
  await page.waitForFunction(() => !document.querySelector('#plan-idea'));
  assert.ok(heard === undefined || JSON.stringify(heard).includes('One folder for the notes'));
  assert.deepEqual(errors, []);
});
