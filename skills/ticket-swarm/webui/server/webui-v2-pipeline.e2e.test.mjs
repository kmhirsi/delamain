import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { IDEA, TICKETS, planWalk } from '../../fixtures/plan-walk.mjs';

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

async function onPlan(t, { viewport = { width: 1440, height: 900 }, held = [] } = {}) {
  const walk = await planWalk();
  held.forEach(walk.hold);
  const context = await browser.newContext({ viewport, colorScheme: 'dark' });
  t.after(async () => {
    await context.close();
    await walk.close();
  });
  const page = await context.newPage();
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
    body: JSON.stringify({ idea: IDEA }),
  });
  const id = await firstPlan(walk.url);
  t.after(() => made);
  await page.goto(`${walk.url}/#plan/${id}`);
  const station = (name) => page.locator(`.pf[data-station="${name}"]`);
  const at = (name) => station(name).waitFor();
  const words = async () => (await page.locator('.pf-step').innerText()).replaceAll(/\s+/gu, ' ');
  const accept = async (question) => {
    await page.locator('.pf-q[data-status="asking"]').filter({ hasText: question }).waitFor();
    await page.locator('[data-accept]').first().click();
  };
  const answerAll = async () => {
    await accept('Which theme does a new user get?');
    await accept('Where does the owner switch the theme?');
    await accept('Which contrast does the dark theme keep?');
    await accept('Which screens do we draw before we build?');
    await at('spec');
  };
  const press = async (item) => {
    await page.locator(`${go}[data-item="${item}"]`).click();
  };
  return { ...walk, page, id, errors, at, station, words, answerAll, press };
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
  await at('story');
  assert.match(await words(), /Marking the journeys/u);
  release('design');

  await page.locator(`${go}[data-item="signoff:story"]`).waitFor();
  assert.deepEqual(await page.locator('.ct-list [data-key^="place:"]').count(), 2);
  await press('signoff:story');
  await at('ui');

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

test('a step that is done opens to be read, and the foot leads back', OPTIONS, async (t) => {
  const { page, errors, at, words, answerAll, press } = await onPlan(t);
  await answerAll();
  await press('approve-scope');
  await page.locator(`${go}[data-item="signoff:story"]`).waitFor();
  await page.locator('[data-item="tile:spec"]').click();
  await at('spec');
  assert.match(await words(), /^Scope is approved\. You can change it here; that reopens UX and UI\. Back to UX$/u);
  await press('next');
  await at('story');
  assert.deepEqual(errors, []);
});

test('a turn that fails says so and one press tries it again', OPTIONS, async (t) => {
  const walk = await onPlan(t);
  const { page, errors, at, words, answerAll, press, failNext } = walk;
  await answerAll();
  failNext('design', 2);
  await press('approve-scope');
  await at('story');
  const again = page.locator('.pf-step[data-tone="red"]').locator(go);
  await again.waitFor();
  assert.match(await words(), /^That did not work\. .*Try again$/u);
  await again.click();
  await page.locator(`${go}[data-item="signoff:story"]`).waitFor();
  assert.equal(turnsOf(walk).filter((name) => name === 'design').length, 3);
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
