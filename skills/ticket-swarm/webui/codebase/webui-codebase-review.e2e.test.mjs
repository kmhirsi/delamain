// The agent review of a part or an area (#241, SPEC 5.10): `reviewPlace`, `POST /codebase/review` and the panel. The
// stand-in Provider answers in place of the agent, with an answer made from the schema the review asks for.
// The slow tests; the fast ones are in webui-codebase-review.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ADR, CANDIDATE_FILE, COST, SKILL, reviewRepo } from '../../fixtures/review-repo.mjs';
import { fileBrowser } from '../../fixtures/file-browser.mjs';
import { codebaseOf } from './webui-codebase.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';
import { startServer } from '../server/webui-server.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

// Imported on first use, so each test fails on its own while the module is missing.
const reviewPlace = async (options) => (await import('./webui-codebase-review.mjs')).reviewPlace(options);

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
/** The review repository, whose `review(part, area)` runs `reviewPlace` over the snapshot of its files. */
const repo = (t, { health } = {}) =>
  reviewRepo(t, {
    health,
    review: (root) => async (part, area) => reviewPlace({ root, part, area, snapshot: await codebaseOf(root) }),
  });

const OPTIONS = { timeout: 60e3 };

void test('a second review with the files unchanged makes no run', OPTIONS, async (t) => {
  const { prompts, review, change } = repo(t);
  const first = await review('Saves');
  const second = await review('Saves');
  assert.equal(second.cached, true);
  assert.deepEqual(second.candidates, first.candidates);
  assert.deepEqual(second.read, first.read);
  assert.equal(second.cost, COST);
  // A change outside the place keeps the answer.
  change('helpers/clamp.mjs');
  assert.equal((await review('Saves')).cached, true);
  assert.equal(prompts().length, 1);
});

void test('a changed file of the place makes the next review run again', OPTIONS, async (t) => {
  const { prompts, review, change } = repo(t);
  await review('Saves');
  change('saves/store.mjs');
  assert.equal((await review('Saves')).cached, false);
  assert.equal(prompts().length, 2);
});

void test('an area is reviewed over its own files, and keeps its own answer', OPTIONS, async (t) => {
  const { prompts, review } = repo(t);
  const area = await review('Web UI', 'Play screen');
  const read = JSON.stringify(area.read);
  assert.ok(read.includes('webui/play.mjs') && read.includes('webui/hud.mjs'), read);
  assert.ok(!read.includes('webui/settings.mjs'), `no file of another area: ${read}`);
  assert.equal((await review('Web UI')).cached, false);
  assert.equal((await review('Web UI', 'Play screen')).cached, true);
  assert.equal((await review('Web UI')).cached, true);
  assert.equal(prompts().length, 2);
});

async function serve(t) {
  const fixture = repo(t);
  const routes = pageRoutes({ root: fixture.root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  fixture.closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, options) => {
    const response = await fetch(`${base}${url}`, { ...options, signal: AbortSignal.timeout(50e3) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const post = (body, origin = base) =>
    call('/codebase/review', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...fixture, call, post };
}

void test('POST /codebase/review answers with the review of the place', OPTIONS, async (t) => {
  const { prompts, post } = await serve(t);
  const first = await post({ part: 'Saves' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.candidates.length, 2);
  assert.equal(first.body.cost, COST);
  assert.equal(first.body.cached, false);
  const second = await post({ part: 'Saves' });
  assert.equal(second.body.cached, true);
  assert.equal(prompts().length, 1);
  const area = await post({ part: 'Web UI', area: 'Play screen' });
  assert.equal(area.status, 200, JSON.stringify(area.body));
  assert.equal(prompts().length, 2);
});

void test('no review runs without a request of the page', OPTIONS, async (t) => {
  const { prompts, call, post } = await serve(t);
  assert.equal((await call('/codebase')).status, 200);
  const foreign = await post({ part: 'Saves' }, 'http://elsewhere.example');
  assert.equal(foreign.status, 403);
  assert.equal(prompts().length, 0);
});

// The panel, in a browser.

const { chrome, skip: SKIP } = await fileBrowser();

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

/** The panel of the part Saves, in a page of the real server. */
async function panel(t) {
  const fixture = repo(t);
  cpSync(FIXTURE, fixture.root, { recursive: true, force: false });
  const home = mkdtempSync(path.join(tmpdir(), 'webui-codebase-review-home-'));
  fixture.closers.push(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const server = await startServer({ root: fixture.root, port: 0, exec, spawn, home });
  fixture.closers.push(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  fixture.closers.push(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15e3);
  await page.goto(`${server.url.replace(/\/$/u, '')}/#codebase/Saves`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const view = page.locator('#view');
  await view.getByRole('button', { name: /numbers and review/iu }).click();
  const button = view.getByRole('button', { name: /^\s*review\s*$/iu });
  await button.waitFor();
  return { ...fixture, page, view, button };
}

const planFix = (scope) => {
  const name = /plan a fix/iu;
  return scope.getByRole('button', { name }).or(scope.getByRole('link', { name }));
};

void test(
  'the panel runs a review on Review, shows it, dismisses a candidate and plans a fix',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const { page, view, button, prompts } = await panel(t);
    await sleep(1000);
    assert.equal(prompts().length, 0, 'the panel alone runs nothing');
    await button.click();
    await view.getByText('m0-title').first().waitFor();
    await view.getByText('m1-title').first().waitFor();
    // The files read are behind their count.
    await view.getByText(/files read/iu).click();
    const text = await view.innerText();
    for (const want of ['m0-problem', 'm0-solution', CANDIDATE_FILE.split('/')[1], 'format.mjs', ADR]) {
      assert.ok(text.includes(want), `the panel has ${want}: ${text}`);
    }
    assert.match(text, /m0-[\w.]*before/iu);
    assert.match(text, /m0-[\w.]*after/iu);
    assert.match(text, /Strong|Worth exploring|Speculative/u);
    assert.match(text, /\$\s?0\.03/u, 'the cost');
    assert.match(text, /\bread\b/iu, 'what the agent read');

    await view
      .getByRole('button', { name: /dismiss/iu })
      .first()
      .click();
    await view.getByText('m0-title').first().waitFor({ state: 'hidden' });
    assert.ok(await view.getByText('m1-title').first().isVisible(), 'the other candidate stays');

    const card = view
      .locator('*')
      .filter({ hasText: 'm1-title' })
      .filter({ has: planFix(page) })
      .last();
    await planFix(card).first().click();
    await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
    await page.locator('#view[data-view="plan"] textarea').first().waitFor();
    // The Plan view draws again when it has read its sessions; the seed must stay.
    await sleep(2000);
    const seed = await page.evaluate(() =>
      [...document.querySelectorAll('#view input, #view textarea')].map((el) => el.value).join('\n'),
    );
    assert.ok(seed.includes('Saves'), `the part in: ${seed}`);
    assert.ok(seed.includes(SKILL), `the skill in: ${seed}`);
    assert.match(seed, /m1-(title|problem)/u, 'the candidate');
    assert.equal(prompts().length, 1);
  },
);
