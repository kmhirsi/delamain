import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { skipReason } from '../../fixtures/phone-walk.mjs';
import { chatAgent, IDEA, planWalk } from '../../fixtures/plan-walk.mjs';
import { watchPlan } from '../../fixtures/tell-plan.mjs';

const skip = await skipReason();
const OPTIONS = { timeout: 120e3, skip };
const go = '.pf-go[data-kind="go"]:not([disabled])';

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

async function onContract(t) {
  const chat = chatAgent();
  const walk = await planWalk({ chat });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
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
  const made = fetch(`${walk.url}/plan`, {
    method: 'POST',
    headers: { origin: walk.url, 'content-type': 'application/json' },
    body: JSON.stringify({ idea: IDEA }),
  });
  t.after(() => made);
  const id = await firstPlan(walk.url);
  await page.goto(`${walk.url}/#plan/${id}`);
  for await (const question of ['Which theme', 'Where does', 'Which contrast', 'Which screens']) {
    await page.locator('.pq-card').filter({ hasText: question }).waitFor();
    await page.locator('[data-accept]').first().click();
  }
  await page.locator(`${go}[data-item="next"]`).filter({ hasText: 'Next: the scope' }).click();
  await page.locator(`${go}[data-item="approve-scope"]`).click();
  await page.locator(`${go}[data-item="signoff:ui"]`).waitFor();
  const at = (name) => page.locator(`.pf[data-station="${name}"]`).waitFor();
  const say = async (text) => {
    const input = page.locator('.pf-agent [data-item="ask"]');
    await input.fill(text);
    await input.press('Enter');
    await page.locator('.pf-agent .talk-you').filter({ hasText: text }).waitFor();
  };
  const plan = async () => (await fetch(`${walk.url}/plan?id=${id}`)).json();
  const role = page.locator('.pf-agent .talk-role');
  const status = (text) => page.locator('.pf-agent .talk-status').filter({ hasText: text }).waitFor();
  return { ...walk, page, id, errors, at, say, plan, role, status, chat };
}

test('each view has its own chat, and a question to one changes nothing', OPTIONS, async (t) => {
  const { page, errors, at, say, plan, role, chat } = await onContract(t);
  const { rev } = await plan();
  await say('Why these screens?');
  await page.locator('.pf-agent .talk-say').filter({ hasText: 'nothing changed' }).waitFor();
  assert.equal((await plan()).rev, rev);
  assert.match(chat.heard[0].role, /UI designer/u);
  assert.match(chat.heard[0].text, /THE SCOPE THE OWNER APPROVED/u);

  await page.keyboard.press('Alt+Digit3');
  await at('code');
  assert.match(await role.innerText(), /Architect/u);
  assert.equal(await page.locator('.pf-agent .talk-you').count(), 0, 'a chat of its own');

  await page.locator('[data-item="agent:ui"]').click();
  await page.locator('.pf-agent .talk-you').filter({ hasText: 'Why these screens?' }).waitFor();
  await at('code');
  await say('And the last one?');
  assert.doesNotMatch(chat.heard.at(-1).text, /THE SCOPE THE OWNER APPROVED/u, 'the plan went with the first message');
  await page.locator('[data-item="tile:story"]').click();
  await at('story');
  assert.match(await role.innerText(), /UX/u);
  await page.locator('.dz-drawn [data-drawing="settings"]').waitFor();
  assert.equal(await page.locator('.dz-drawn').count(), 2, 'the drawings stand at their places');
  assert.deepEqual(errors, []);
});

test('a change waits on a card, goes in on Accept and comes out on Undo', OPTIONS, async (t) => {
  const { page, errors, say, plan } = await onContract(t);
  await page.locator('[data-item="tile:code"]').click();
  await page.locator('.pf-go').click();
  await page.locator(`${go}[data-item="signoff:code"]`).waitFor();
  const files = async () => (await plan()).impact.files.map((one) => one.path);
  const before2 = await files();
  await say('Change where the choice is kept');
  const card = page.locator('.talk-change[data-state="open"]');
  await card.waitFor();
  assert.match(
    await card.innerText(),
    /Adds 1 file[\s\S]*The other two views keep their approval[\s\S]*theme-store\.js/u,
  );
  assert.deepEqual(await files(), before2);
  await card.locator('[data-draft="accept"]').click();
  await page.locator('.talk-change-done').waitFor();
  assert.deepEqual(await files(), [...before2, 'src/theme-store.js']);
  await page.locator('[data-draft="undo"]').click();
  await page.locator('.talk-draft-line').filter({ hasText: 'Undone' }).waitFor();
  assert.deepEqual(await files(), before2);
  assert.deepEqual(errors, []);
});

test('the owner sees the agent at work, steers it and stops it', OPTIONS, async (t) => {
  const { page, errors, say, status } = await onContract(t);
  await say('wait for it');
  await status(/Reading app\.js · 0:0/u);
  assert.equal(await page.locator('.pf-agent .talk-send').getAttribute('aria-label'), 'Stop');
  await page.locator('[data-item="tile:ui"] > small').filter({ hasText: 'working' }).waitFor();
  await page.locator('.pf-agent [data-item="ask"]').press('Escape');
  await page.locator('.pf-agent .talk-note').filter({ hasText: 'Stopped.' }).waitFor();
  await page.locator('.pf-agent [data-item="ask"]').fill('/');
  const first = page.locator('.pf-agent .ck-pop [role="option"]').first();
  assert.match(await first.innerText(), /\/compact/u);
  await page.locator('.pf-agent [data-item="ask"]').fill('');
  await say('redraw it larger');
  await page.locator('.talk-change[data-state="drawn"]').filter({ hasText: 'version 2' }).waitFor();
  assert.deepEqual(errors, []);
});

const windowOf = (page, chat) =>
  page.locator(chat).evaluate((el) => ({
    head: [...el.querySelectorAll('.talk-acts button')]
      .filter((one) => one.checkVisibility() && one.title !== 'Close (Esc)')
      .map((one) => one.getAttribute('aria-label')),
    status: Boolean(el.querySelector('.talk-status')?.checkVisibility()),
    sees: Boolean(el.querySelector('.ck-sees')?.checkVisibility()),
    settings: [...el.querySelectorAll('.ck-pick-text')].filter((one) => one.checkVisibility()).length,
    placeholder: el.querySelector('.talk-input').placeholder,
  }));

test('the planner talks in the same chat window as Delamain, and is stopped there', OPTIONS, async (t) => {
  const { page, errors, say, role, status, chat, id, url } = await onContract(t);
  await page.locator('[data-item="agent:plan"]').click();
  assert.match(await role.innerText(), /Planner/u);
  const steps = page.locator('.pf-agent .talk-log');
  await steps.getByText('The idea, and the first read of the repo').waitFor();
  await say('Why these screens?');
  await steps.locator('.talk-say').filter({ hasText: 'nothing changed' }).waitFor();
  assert.match(chat.heard.at(-1).role, /Planner/u);
  await say('wait for it');
  await status(/Reading app\.js · 0:0/u);
  await page.locator('.pf-agent [data-item="ask"]').press('Escape');
  await steps.locator('.talk-note').filter({ hasText: 'Stopped.' }).waitFor();
  const planners = await windowOf(page, '.pf-agent');
  await page.goto(`${url}/#codebase`);
  await page.locator('.pet-orb').click();
  await page.locator('.pet-panel').waitFor();
  assert.deepEqual(planners, await windowOf(page, '.pet-panel'));
  await page.goto(`${url}/#plan/${id}?tab=spec`);
  await page.locator('.pf-agent .talk-you').filter({ hasText: 'Why these screens?' }).waitFor();
  assert.deepEqual(errors, []);
});

test('a size set for every chat in one chat holds in the others', OPTIONS, async (t) => {
  const { page, errors, url } = await onContract(t);
  const seg = (name) => page.getByRole('group', { name: 'Make it shorter at' }).getByRole('button', { name });
  await page.locator('.pf-agent .ck-pick[data-menu-of="set"]').click();
  assert.equal(await seg('Auto').getAttribute('aria-pressed'), 'true');
  await seg('100k').click();
  await page.getByRole('button', { name: 'Use 100k for every chat' }).click();
  await page.locator('.ck-pop-note').filter({ hasText: 'Every chat uses this size' }).waitFor();
  assert.equal((await (await fetch(`${url}/pet/options`)).json()).size, 100_000);
  await page.keyboard.press('Escape');
  await page.locator('[data-item="agent:code"]').click();
  await page.locator('.pf-agent .ck-pick[data-menu-of="set"]').click();
  assert.equal(await seg('100k').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
});
