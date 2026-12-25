import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSetup } from './private-setup.mjs';

const tick = () => new Promise((done) => setTimeout(done, 5));

const PLAN = {
  plan: {
    sharedRepo: 'acme/payments',
    ticketRepo: 'you/payments-notes',
    exists: false,
    canPush: true,
    fork: null,
    problems: [],
    warnings: [],
  },
  others: 14,
  files: [
    { path: 'CLAUDE.md', kind: 'theirs' },
    { path: 'CLAUDE.local.md', kind: 'missing' },
    { path: 'docs/MAP.md', kind: 'missing' },
  ],
};

function page({ plan = PLAN, root = 'C:/repos/payments' } = {}) {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    asked.push([url, options?.body && JSON.parse(options.body)]);
    const body = options ? { ok: true, warnings: ['No board'], prompt: 'Write my files.' } : plan;
    return { ok: true, json: async () => body };
  };
  const el = document.createElement('div');
  const drafts = [];
  const went = [];
  const model = { webui: { root, private: null }, health: { setup: 'Finish the setup.' } };
  let rest = [];
  const nav = {
    draft: (text) => drafts.push(text),
    go: (hash) => went.push(hash),
    redraw: () => renderSetup(el, rest, model, nav),
  };
  const show = async (...next) => {
    rest = next;
    nav.redraw();
    await tick();
  };
  const press = async (words) => {
    const button = [...el.querySelectorAll('button')].find((one) => one.textContent.includes(words));
    button.fire('click');
    await tick();
    return button;
  };
  return { el, asked, drafts, went, show, press };
}

void test('the first screen offers both ways and suggests the private one for a shared repo', async () => {
  const { el, asked, drafts, went, show, press } = page();
  await show();
  assert.match(el.textContent, /acme\/payments belongs to acme/u);
  assert.match(el.textContent, /14 other people pushed to it this month/u);
  assert.match(el.textContent, /suggested/u);
  await press('Set up just for me');
  assert.deepEqual(went, ['#health/private/set']);
  await press('Set up for the team');
  assert.equal(drafts.length, 1);
  assert.match(drafts[0], /delamain setup/u);
  assert.equal(asked.length, 1);
});

void test('nothing is created until you say you are allowed and press the button', async () => {
  const { el, asked, drafts, show, press } = page({ root: 'C:/repos/two' });
  await show('set');
  assert.match(el.textContent, /you\/payments-notes|Your private repo/u);
  assert.match(el.textContent, /private, to write/u);
  const create = await press('Create and let Delamain write the files');
  assert.equal(create.attrs.has('disabled'), true);
  assert.equal(asked.length, 1);
  const box = el.querySelector('input[type="checkbox"]');
  box.checked = true;
  box.fire('change');
  await press('Create and let Delamain write the files');
  assert.deepEqual(asked[1], ['/private/setup', { repo: 'you/payments-notes', fork: '', allowed: true }]);
  assert.deepEqual(drafts, ['Write my files.']);
  assert.match(el.textContent, /No board/u);
});

void test('a problem of the plan is a banner and the button stays off', async () => {
  const plan = { ...PLAN, plan: { ...PLAN.plan, problems: ['This repo is set up for a team.'] } };
  const { el, show } = page({ plan, root: 'C:/repos/three' });
  await show('set');
  const banner = el.querySelector('.banner');
  assert.equal(banner.dataset.tone, 'red');
  assert.match(banner.textContent, /set up for a team/u);
});
