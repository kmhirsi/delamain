import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { keptDrafts } from '../codebase/webui-codebase-kept.mjs';
import { builder } from '../codebase/webui-codebase-thread.mjs';
import { runGit } from '../home/webui-projects.mjs';
import { noteRepo } from '../home/webui-repos.mjs';
import { startLauncher } from '../server/webui-launcher.mjs';
import { startServer } from '../server/webui-server.mjs';
import { readState, writeState, writeStep } from './setup-state.mjs';

const WAIT_MS = 30e3;
const BOARD = 'docs/agents/board.json';
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=me@example.com', '-c', 'commit.gpgsign=false'];
const MAP =
  '# Map\n\n## Shop\n\nSells things.\n\n- **Cart**: holds what you buy. `src/shop/`\n\n## Pay\n\nTakes money.\n\n- **Card**: charges a card. `src/pay/`\n';
const PLAN = {
  sharedRepo: 'acme/shop',
  ticketRepo: 'me/shop-notes',
  exists: false,
  canPush: true,
  fork: null,
  problems: [],
  warnings: [],
  steps: [],
};

Object.assign(process.env, {
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'user.name',
  GIT_CONFIG_VALUE_0: 'Test',
  GIT_CONFIG_KEY_1: 'user.email',
  GIT_CONFIG_VALUE_1: 'me@example.com',
});

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await Promise.all([closeBrowser(browser), builder.close()]);
});

function place(t) {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'setup-walk-')));
  t.after(() => removeLater(dir));
  return dir;
}

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}

const git = (root, ...args) => execFileSync('git', ['-C', root, ...IDENTITY, ...args], { encoding: 'utf8' }).trim();
const textOf = (root, file) => readFileSync(path.join(root, file), 'utf8');
const boardIn = (root) => JSON.parse(readFileSync(path.join(root, BOARD), 'utf8'));

const CHECKS = [
  ['agent-cli', '2.1.0'],
  ['agent-signin', 'signed in'],
  ['gh-login', 'logged in'],
  ['webui-skills', '7 skills'],
  ['agent-definitions', '5 agents'],
  ['claude-md', '1 KB'],
].map(([id, detail]) => ({ id, detail, status: 'pass', provider: 'claude' }));

const done = (out = '') => ({ code: 0, out, err: '' });

function fakeCli(root) {
  const calls = [];
  const run = async (args) => {
    calls.push(args.filter((one) => one !== root && one !== '--root').join(' '));
    if (args[0] === 'health') {
      return done(JSON.stringify({ checks: CHECKS }));
    }
    if (args.includes('--dry-run')) {
      return done(JSON.stringify(PLAN));
    }
    const board = args.includes('--local') ? {} : { owner: 'acme', number: 7 };
    write(root, { [BOARD]: JSON.stringify({ repo: 'acme/shop', ...board, swarm: { checks: ['guess'] } }) });
    return done();
  };
  return { run, calls };
}

const nothing = {
  exec: async () => ({ code: 0, out: '' }),
  spawn: () => {
    throw new Error('no process in this test');
  },
};

async function serve(t, root, home) {
  const cli = fakeCli(root);
  const server = await startServer({ root, port: 0, home, privateRun: cli.run, ...nothing });
  t.after(() => server.close());
  return { url: server.url, calls: cli.calls };
}

async function pageAt(t, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT_MS);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url, { waitUntil: 'commit' });
  return { page, errors };
}

const heading = (page, words) =>
  page.locator('.su-stage h2, .su-welcome h2, .su-stage h1, .su-welcome h1', { hasText: words }).waitFor();
const press = (page, act) => page.locator(`[data-act="${act}"]:not([disabled])`).first().click();
const side = (page) =>
  page.locator('.su-side li').evaluateAll((rows) => rows.map((row) => `${row.dataset.step}: ${row.dataset.state}`));

void test('from a folder outside git to a new project that is set up, in one browser tab', async (t) => {
  const home = place(t);
  mkdirSync(path.join(home, 'code'));
  const started = {};
  const spawn = (_, args) => {
    const root = args[args.indexOf('--root') + 1];
    void serve(t, root, home).then((server) => {
      Object.assign(started, server, { root });
      noteRepo({ home, root, port: Number(new URL(server.url).port) });
    });
    return Object.assign(new EventEmitter(), { unref() {} });
  };
  const launcher = await startLauncher({
    home,
    port: 0,
    spawn,
    git: async (args, options) => runGit([...IDENTITY, ...args], options),
  });
  t.after(() => launcher.close());
  const { page, errors } = await pageAt(t, launcher.url);
  await page.locator('[data-way=new]').click();
  const folders = Promise.withResolvers();
  await page.route(/repos\/folders\?dir=.*code/u, async (route) => {
    await folders.promise;
    await route.continue();
  });
  await page.locator('.pj-folders button', { hasText: 'code' }).click();
  await page.locator('[data-field=name]').pressSequentially('my-');
  folders.resolve();
  await page.locator('.pj-none', { hasText: 'No folders in here' }).waitFor();
  await page.keyboard.type('app');
  assert.equal(await page.locator('[data-field=name]').inputValue(), 'my-app', 'a late answer keeps what is typed');
  await press(page, 'new');
  await heading(page, 'my-app is a blank page');
  assert.equal(new URL(page.url()).hash, '#start');
  assert.equal(started.root, path.join(home, 'code', 'my-app'));
  assert.equal(readState(started.root), null, 'nothing is written before a choice');
  await press(page, 'begin');
  await heading(page, 'Only you see Delamain here');
  await press(page, 'who-here');
  await heading(page, 'What must pass before a change lands?');
  assert.deepEqual((await side(page)).slice(0, 5), [
    'who: done',
    'health: done',
    'map: skipped',
    'stories: skipped',
    'ui: skipped',
  ]);
  await press(page, 'accept');
  await heading(page, 'Where should the tickets live?');
  assert.match(await page.locator('.su-cards').textContent(), /Put this project on GitHub/u);
  await page.locator('input[value=later]').check();
  await press(page, 'board');
  await heading(page, 'What do you want to build?');
  await press(page, 'finish');
  await page.waitForFunction(() => location.hash === '#home');
  await page.locator('#setup-note .setup-bar-meter').waitFor({ state: 'hidden' });
  assert.deepEqual(started.calls[0], 'setup --local --no-agent --skills-home');
  assert.equal(
    started.calls.some((call) => call.startsWith('setup') && !call.includes('--local')),
    false,
  );
  assert.deepEqual(errors, []);
});

function shop(t, more = {}) {
  const root = place(t);
  write(root, {
    'package.json': JSON.stringify({ name: 'shop', scripts: { test: 'node ok.js', lint: 'node no.js' } }),
    'ok.js': '',
    'no.js': 'console.error("1 lint error"); process.exit(1)',
    'src/shop/cart.js': "import { card } from '../pay/card.js';\nexport const cart = [card];\n",
    'src/pay/card.js': 'export const card = 1;\n',
    ...more,
  });
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  git(root, 'config', 'user.name', 'Me');
  git(root, 'config', 'user.email', 'me@example.com');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'Start');
  git(root, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git');
  return root;
}

void test('a repo with code: the map is looked at, the rules are tried, the board is made and the setup saved', async (t) => {
  const root = shop(t);
  writeState(root, {
    who: 'team',
    steps: { who: { state: 'done' }, health: { state: 'done' }, map: { state: 'review', costUsd: 0.5, ms: 60e3 } },
  });
  keptDrafts('map').set(`${root}\nfirst`, { before: null, after: MAP, diff: '', cost: 0.5 });
  const { url, calls } = await serve(t, root, place(t));
  const { page, errors } = await pageAt(t, url);
  const bar = page.locator('#setup-note');
  await bar.getByText('Architecture is ready for you to look at').waitFor();
  assert.equal(await page.locator('.activity a[href="#map"][data-shut]').count(), 1);
  await bar.getByRole('link', { name: 'Go on' }).click();
  await heading(page, 'shop has 2 parts');
  await page.locator('.su-picture[data-ready]').waitFor();
  assert.equal(existsSync(path.join(root, 'docs', 'MAP.md')), false, 'the map waits for a yes');
  await press(page, 'accept');
  await heading(page, 'What do people do in it?');
  assert.equal(readFileSync(path.join(root, 'docs', 'MAP.md'), 'utf8'), MAP);
  await press(page, 'skip');
  await heading(page, 'What must pass before a change lands?');
  await press(page, 'try');
  await page.locator('.su-rules li[data-state=bad]', { hasText: 'fails today' }).waitFor();
  await page.locator('.su-rules li[data-state=ok]', { hasText: 'passes' }).waitFor();
  await page.locator('[data-act=accept]', { hasText: 'Use this rule' }).click();
  await heading(page, 'Where should the tickets live?');
  await press(page, 'board');
  await heading(page, 'What do you want to build?');
  assert.deepEqual(calls, ['setup --no-agent --no-health']);
  assert.deepEqual(boardIn(root).swarm.checks, ['npm run test']);
  await press(page, 'fix-failing');
  assert.match(await page.locator('.su-idea textarea').inputValue(), /Lint: npm run lint/u);
  await press(page, 'save');
  await page.locator('.su-save').waitFor({ state: 'detached' });
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Set up Delamain');
  assert.deepEqual(errors, []);
});

void test('stealth mode is chosen first, needs the tick, and is the suggestion in a repo of others', async (t) => {
  const root = shop(t);
  git(root, 'commit', '-q', '--amend', '--no-edit', '--author=Other <other@example.com>');
  const { url, calls } = await serve(t, root, place(t));
  const { page, errors } = await pageAt(t, url);
  await heading(page, 'Welcome. This is shop.');
  await press(page, 'begin');
  await heading(page, 'Who should see Delamain here?');
  assert.match(await page.locator('.su-choice[data-on]').textContent(), /Just me, in stealth mode/u);
  await press(page, 'who-mine');
  const make = page.locator('[data-act=stealth]');
  await make.waitFor();
  assert.equal(await make.isDisabled(), true);
  assert.deepEqual(calls, ['setup --private --dry-run --json']);
  assert.equal(readState(root), null);
  await page.locator('[data-act=allow]').check();
  await make.click();
  await heading(page, 'Map the code');
  assert.equal(calls[1], 'setup --private --skills-home --repo me/shop-notes');
  assert.deepEqual(errors, []);
});

const STORY = '# Stories\n\n## Shop\n\n### Buy\n\n1. Open it. `src/shop/cart.js`\n2. Pay. `src/pay/card.js`\n';

void test('a repo set up long ago is repaired step by step, and a chat can do the rest', async (t) => {
  const old = { repo: 'acme/shop', swarm: { checks: ['npm run test'] } };
  const root = shop(t, {
    'docs/MAP.md': '# Map\n\n## Shop\n\nSells things.\n\n## Pay\n\nTakes money.\n',
    'docs/STORIES.md': STORY,
    'docs/agents/board.json': JSON.stringify(old),
    '.oxlintrc.json': JSON.stringify({ rules: { eqeqeq: 'off' } }),
  });
  const { url } = await serve(t, root, place(t));
  const { page, errors } = await pageAt(t, url);
  const strip = page.locator('#setup-note');
  await strip.getByRole('link', { name: 'Fix it step by step' }).click();
  await heading(page, 'of the setup need a repair');
  assert.equal(await strip.isHidden(), true);
  assert.match(await page.locator('[data-part=map]').textContent(), /old form: no file is on it/u);
  assert.equal(await page.locator('[data-part=who]').getAttribute('data-state'), 'ok');
  assert.equal(readState(root), null, 'nothing is written before a press');
  await press(page, 'repair');
  await heading(page, 'The map is in an old form');
  assert.match(await page.locator('.su-lead').textContent(), /none of the 4 source files is on it/u);
  assert.deepEqual((await side(page)).slice(0, 3), ['who: done', 'health: done', 'map: now']);
  await page.evaluate(() => {
    location.hash = '#home';
  });
  await strip.getByText(/repairs left/u).waitFor();
  assert.equal(await page.locator('.activity a[data-shut]').count(), 0);
  await strip.getByRole('link', { name: 'Go on' }).click();
  keptDrafts('map').set(`${root}\nfirst`, { before: textOf(root, 'docs/MAP.md'), after: MAP, diff: '', cost: 0.5 });
  writeStep(root, 'map', { state: 'review', data: { mode: 'first' }, costUsd: 0.5, ms: 60e3 });
  await page.reload();
  await heading(page, 'shop has 2 parts');
  await press(page, 'accept');
  await heading(page, 'Why are these lint rules off?');
  assert.equal(textOf(root, 'docs/MAP.md'), MAP);
  await page.locator('[data-reason]').first().fill('Null checks use ==');
  await page.keyboard.press('Enter');
  await heading(page, 'What must pass before a change lands?');
  assert.match(textOf(root, 'docs/agents/accepted-lint-rules.json'), /Null checks use ==/u);
  await press(page, 'rules-on');
  await heading(page, 'Where should the tickets live?');
  assert.deepEqual(boardIn(root), old, 'the commands of the repo stay');
  await page.locator('input[value=later]').check();
  await press(page, 'board');
  await heading(page, 'left for later. What do you want to build?');
  await page.getByRole('button', { name: 'Let a chat do the rest' }).click();
  await page.getByText('Acts alone').first().waitFor();
  assert.match(
    await page.locator('.ck textarea, .pet textarea, [role=dialog] textarea').first().inputValue(),
    /^Finish the Delamain setup/u,
  );
  assert.deepEqual(errors, []);
});
