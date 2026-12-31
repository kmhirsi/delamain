import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { IDEA, REFACTOR, TICKETS, planWalk } from '../../fixtures/plan-walk.mjs';
import { watchPlan } from '../../fixtures/tell-plan.mjs';

const skip = await skipReason();
const OPTIONS = { timeout: 240e3, skip };
const AT_ONCE = 1500;
const go = '.pf-go[data-kind="go"]:not([disabled])';
const works = '.pf-go[data-kind="work"]';

let browser = null;

before(async () => {
  browser = skip ? null : await launchBrowser();
});

after(() => closeBrowser(browser));

async function firstPlan(url) {
  const { sessions } = await (await fetch(`${url}/plan`)).json();
  if (sessions.length > 0) {
    return sessions[0].id;
  }
  await sleep(50);
  return firstPlan(url);
}

async function onPlan(t, { viewport = { width: 1440, height: 900 }, held = [], refactor = null } = {}) {
  const walk = await planWalk({ refactor });
  held.forEach(walk.hold);
  const context = await browser.newContext({ viewport, colorScheme: 'dark' });
  const page = await context.newPage();
  const tell = watchPlan(t, walk, page);
  t.after(async () => {
    await tell();
    await context.close();
    await walk.close();
  });
  page.setDefaultTimeout(40e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() === 404) {
      errors.push(response.url());
    }
  });
  const made = fetch(`${walk.url}/plan`, {
    method: 'POST',
    headers: { origin: walk.url, 'content-type': 'application/json' },
    body: JSON.stringify({ idea: refactor ? REFACTOR : IDEA }),
  });
  const id = await firstPlan(walk.url);
  t.after(() => made);
  await page.goto(`${walk.url}/#plan/${id}`);
  const station = (name) => page.locator(`.pf[data-station="${name}"]`);
  const at = (name) => station(name).waitFor();
  const words = async () => (await page.locator('.pf-step').innerText()).replaceAll(/\s+/gu, ' ');
  const accept = async (question) => {
    await page.locator('.pq-card').filter({ hasText: question }).waitFor();
    await page.locator('[data-accept]').first().click();
  };
  const toSpec = async () => {
    await page.locator(`${go}[data-item="next"]`).filter({ hasText: 'Next: the scope' }).click();
    await at('spec');
  };
  const answerAll = async () => {
    await accept('Which theme does a new user get?');
    await accept('Where does the owner switch the theme?');
    await accept('Which contrast does the dark theme keep?');
    await accept('Which screens do we draw before we build?');
    await toSpec();
  };
  const toScope = async () => {
    await accept('Which theme does a new user get?');
    await toSpec();
  };
  const press = async (item) => {
    await page.locator(`${go}[data-item="${item}"]`).click();
  };
  return { ...walk, page, id, errors, at, station, words, answerAll, toScope, press };
}

function contractIn(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const branch = git('for-each-ref', '--format=%(refname:short)', 'refs/heads/parent').trim();
  return git('show', `${branch}:docs/mockups/p${branch.split('/')[1]}/contract.md`);
}

const turnsOf = (walk) => walk.turns.map((turn) => turn.name);

test('a plan goes from its first question to the build, one step at a time', OPTIONS, async (t) => {
  const walk = await onPlan(t);
  const { page, errors, at, words, answerAll, press, hold, release, tracker } = walk;
  await answerAll();
  assert.match(await words(), /^Is this the right feature\?.*Approve the scope$/u);
  assert.deepEqual(turnsOf(walk), ['round-1', 'round-2', 'scope'], 'nothing is drawn before the scope is approved');

  const locked = page.locator('[data-item="tile:code"]');
  assert.equal(await locked.getAttribute('aria-disabled'), 'true');
  await locked.click({ force: true });
  await page.locator('.pf-tip[data-on="true"]').filter({ hasText: 'Opens when Scope is approved.' }).waitFor();
  assert.equal(await walk.station('spec').count(), 1);

  hold('design');
  await press('approve-scope');
  await page.locator(works).waitFor({ timeout: AT_ONCE });
  await at('ui');
  assert.match(await words(), /Listing the screens/u);
  release('design');

  await page.locator(`${go}[data-item="signoff:ui"]`).waitFor();
  assert.deepEqual(turnsOf(walk).filter((name) => name === 'code').length, 0, 'the architecture waits to be asked');
  await page.locator('[data-item="tile:code"]').click();
  await at('code');
  assert.match(await words(), /Architecture is not started\..*Find the files$/u);
  await page.locator('[data-item="tile:story"]').click();
  await at('story');
  const places = page.locator('.ct-list [data-key^="place:"]');
  await places.nth(1).waitFor();
  assert.equal(await places.count(), 2);
  await press('signoff:story');
  await at('ui');
  assert.equal(
    await page.locator('[data-item="tile:tickets"]').getAttribute('title'),
    'Opens when UI and Architecture are approved.',
  );

  await page.locator(`${go}[data-item="signoff:ui"]`).waitFor();
  assert.equal(await page.locator('.pu-card').count(), 2, 'every drawing at once');
  assert.match(await words(), /Approve 2 drawings$/u);
  await page.locator('.pu-card').first().click();
  await page.locator('[data-item="row:all"], [data-item="all"]').first().waitFor();

  hold('code');
  await press('signoff:ui');
  await at('code');
  assert.match(await words(), /Reading the parts/u);
  release('code');

  hold('tickets');
  await press('signoff:code');
  await at('tickets');
  await page.locator(works).waitFor({ timeout: AT_ONCE });
  assert.match(await words(), /Cutting the tickets/u);
  release('tickets');

  await page.locator(`${go}[data-item="gate-create"]`).waitFor();
  assert.equal(await page.locator('.pf-main .canvas [data-item^="node:"]').count(), TICKETS.length);
  const total = Number(/Create (?<n>\d+) tickets$/u.exec(await words()).groups.n);
  await press('gate-create');
  await at('build');
  assert.equal(await page.getByRole('dialog').count(), 0, 'the step is the question: no second one');
  assert.equal(tracker.issues.size, total + 1, 'the feature and its tickets');
  assert.match(await words(), /Nothing runs until you start it\. Start the build$/u);
  assert.equal(await page.locator('.pf-track [data-state="done"]').count(), 7);
  assert.deepEqual(errors, []);
});

test('the screens are drawn by themselves after a turn that waited for the views', OPTIONS, async (t) => {
  const { page, answerAll, press, id, url } = await onPlan(t);
  await answerAll();
  let held = 0;
  await page.route('**/plan/impact', async (route) => {
    held += 1;
    await route.fulfill({ json: { held: true } });
  });
  await press('approve-scope');
  await page.locator(`${go}[data-item="estimate-impact"]`).waitFor();
  assert.equal(held, 1);
  const headers = { origin: url, 'content-type': 'application/json' };
  const made = await fetch(`${url}/plan/impact`, { method: 'POST', headers, body: JSON.stringify({ id }) });
  assert.equal(made.status, 200);
  await page.locator(`${go}[data-item="signoff:ui"]`).waitFor();
});

test('a press counts when the page is drawn again before the button is released', OPTIONS, async (t) => {
  const { page, id, url } = await onPlan(t);
  const card = page.locator('.pq-card').filter({ hasText: 'Which theme does a new user get?' });
  await card.waitFor();
  await sleep(AT_ONCE);
  const asked = Promise.withResolvers();
  const pressed = Promise.withResolvers();
  await page.route(`**/plan?id=${id}`, async (route) => {
    asked.resolve();
    await pressed.promise;
    await route.continue();
  });
  const headers = { origin: url, 'content-type': 'application/json' };
  const body = JSON.stringify({ id, model: 'sonnet' });
  assert.equal((await fetch(`${url}/plan/planner`, { method: 'POST', headers, body })).status, 200);
  await asked.promise;
  const button = await page.locator('[data-accept]').first().elementHandle();
  await button.hover();
  await page.mouse.down();
  const read = page.waitForResponse((one) => one.url().endsWith(`/plan?id=${id}`));
  pressed.resolve();
  await read;
  await sleep(200);
  assert.equal(await button.evaluate((el) => el.isConnected), true, 'the button stays until it is released');
  await page.mouse.up();
  await card.waitFor({ state: 'detached' });
});

test('a step that is done opens to be read, and the foot leads back', OPTIONS, async (t) => {
  const { page, errors, at, words, answerAll, press } = await onPlan(t);
  await answerAll();
  await press('approve-scope');
  await page.locator(`${go}[data-item="signoff:ui"]`).waitFor();
  await page.locator('[data-item="tile:spec"]').click();
  await at('spec');
  assert.match(
    await words(),
    /^Scope is approved\. You can change it here; that reopens UI, UX and Architecture\. Back to UI$/u,
  );
  await press('next');
  await at('ui');
  assert.deepEqual(errors, []);
});

test('a turn that fails says so and one press tries it again', OPTIONS, async (t) => {
  const walk = await onPlan(t);
  const { page, errors, at, words, answerAll, press, failNext } = walk;
  await answerAll();
  failNext('design', 2);
  await press('approve-scope');
  await at('ui');
  const again = page.locator('.pf-step[data-tone="red"]').locator(go);
  await again.waitFor();
  assert.match(await words(), /^That did not work\. .*Try again$/u);
  await again.click();
  await page.locator('[data-item="tile:story"]').click();
  await page.locator(`${go}[data-item="signoff:story"]`).waitFor();
  assert.equal(turnsOf(walk).filter((name) => name === 'design').length, 3);
  assert.deepEqual(errors, []);
});

test('a refactor goes from the scope to the architecture, and pays for no UX', OPTIONS, async (t) => {
  const walk = await onPlan(t, { refactor: {} });
  const { page, errors, at, words, toScope, press, tracker, root } = walk;
  await toScope();
  const said = page.locator('.pf-shows');
  assert.match(await said.innerText(), /^Nothing changes on screen\./u);
  assert.match(await words(), /Architecture is next\. Approve the scope$/u);
  const tile = (id) => page.locator(`[data-item="tile:${id}"]`);
  const skipped = [await tile('story').innerText(), await tile('ui').innerText()];
  assert.deepEqual(
    skipped.map((text) => text.split('\n').at(-1)),
    ['no change', 'no change'],
  );
  await press('approve-scope');
  await at('code');
  await press('signoff:code');
  await at('tickets');
  await press('gate-create');
  await at('build');
  assert.deepEqual(turnsOf(walk), ['round-1', 'scope', 'still', 'tickets']);
  const bodies = [...tracker.issues.values()].map((issue) => issue.body).filter((body) => body.includes('Test seam'));
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every((body) => body.includes('- [ ] Every screen stays as it is')));
  const contract = contractIn(root);
  assert.match(contract, /Weight: lean, nothing changes on screen\./u);
  assert.match(contract, /Signed: Architecture yes\./u);
  assert.deepEqual(errors, []);
});

test('the owner opens UX on a plan that the planner calls a refactor, and closes it again', OPTIONS, async (t) => {
  const walk = await onPlan(t, { refactor: {} });
  const { page, errors, at, words, toScope, press } = walk;
  await toScope();
  await page.locator('[data-item="say-shows"]').click();
  await page.locator('.pf-shows[data-shows="changes"]').waitFor();
  assert.match(await words(), /UI, UX and Architecture are drawn from what you approve here/u);
  await press('approve-scope');
  await at('story');
  await page.locator(`${go}[data-item="signoff:story"]`).waitFor();
  assert.equal(turnsOf(walk).filter((name) => name === 'design').length, 1);
  await page.locator('[data-item="tile:spec"]').click();
  await at('spec');
  await page.locator('[data-item="say-shows"]').click();
  await at('code');
  await page.locator(`${go}[data-item="signoff:code"]`).waitFor();
  assert.equal(turnsOf(walk).at(-1), 'still', 'the scope stays approved: the owner said it');
  assert.deepEqual(errors, []);
});

test('a refactor that touches a screen opens UX again, and the owner decides', OPTIONS, async (t) => {
  const seen = [{ what: 'The list no longer blinks when a note is saved', why: 'src/app.js drew it twice.' }];
  const { page, errors, at, words, toScope, press } = await onPlan(t, { refactor: { seen } });
  await toScope();
  await press('approve-scope');
  await at('story');
  const alarm = page.locator('[data-item="touched"]');
  await alarm.waitFor();
  assert.match(await alarm.innerText(), /The plan touches the screen[\s\S]*no longer blinks/u);
  assert.match(await words(), /^You approved that nothing changes on screen\..*Open UX$/u);
  assert.equal(await page.locator('[data-item="tile:tickets"]').getAttribute('aria-disabled'), 'true');
  await page.locator('[data-item="still-same"]').click();
  await at('code');
  await page.locator(`${go}[data-item="signoff:code"]`).waitFor();
  await alarm.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('on a phone the next step keeps its place, on a short step and on a long one', OPTIONS, async (t) => {
  const { page, errors, release } = await onPlan(t, { viewport: { width: 390, height: 844 }, held: ['round-1'] });
  const foot = async () => {
    const box = await page.locator('.pf-step').boundingBox();
    return Math.round(box.y + box.height);
  };
  await page.locator(works).waitFor();
  const reading = await foot();
  release('round-1');
  await page.locator('[data-accept]').first().waitFor();
  assert.equal(await foot(), reading);
  assert.deepEqual(errors, []);
});
