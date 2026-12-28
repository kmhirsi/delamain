import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOffer, renderClean } from './clean-up.mjs';

const tick = () => new Promise((done) => setTimeout(done, 5));

const FULL = {
  private: null,
  github: true,
  board: { owner: 'acme', number: 4 },
  groups: [
    { id: 'copies', files: 1023, tracked: 1023, names: ['.claude/skills/tdd/SKILL.md'] },
    { id: 'views', files: 2, tracked: 2, names: ['docs/MAP.md', 'docs/STORIES.md'] },
    { id: 'guide', files: 1, tracked: 1, names: ['CLAUDE.md'] },
  ],
  done: null,
};

const DONE = {
  way: 'gone',
  copy: '.claude/swarm/cleaned/one',
  files: 1025,
  committed: true,
  waiting: 1026,
  others: 0,
  onMain: 1025,
  named: ['package.json'],
  namedMore: 0,
  message: 'Take Delamain out of the repo',
};

const after = (more) => ({ ...FULL, groups: [], done: { ...DONE, ...more } });
const stealth = (more) => after({ way: 'stealth', named: [], ...more });

function page(root, answers) {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    asked.push(options?.body ? JSON.parse(options.body) : url);
    return { ok: true, json: async () => answers.shift() };
  };
  const el = document.createElement('div');
  const went = [];
  const drafts = [];
  const model = { webui: { root } };
  const nav = {
    draft: (text) => drafts.push(text),
    go: (hash) => went.push(hash),
    redraw: () => renderClean(el, model, nav),
  };
  const act = (name) => el.querySelector(`[data-act="${name}"]`);
  const press = async (name) => {
    act(name).fire('click');
    await tick();
  };
  return { el, asked, went, drafts, model, nav, act, press };
}

void test('nothing leaves the repo before the button, then the change waits for a commit', async () => {
  const { el, asked, went, model, nav, act, press } = page('C:/one', [
    FULL,
    after(),
    after({ waiting: 0 }),
    { ...FULL, groups: [] },
  ]);
  nav.redraw();
  await tick();
  assert.match(el.textContent, /Remove Delamain completely/u);
  assert.match(el.textContent, /1,023 files/u);
  assert.match(el.textContent, /The past still shows Delamain/u);
  assert.deepEqual(asked, ['/clean']);
  assert.match(cleanOffer(model, nav).node.textContent, /1,025 files of Delamain are in this repo/u);
  await press('remove');
  assert.deepEqual(asked[1], { act: 'remove', way: 'gone' });
  assert.match(el.textContent, /not committed yet/u);
  assert.match(el.textContent, /1 file of yours still names Delamain/u);
  assert.match(cleanOffer(model, nav).node.textContent, /the change waits for a commit/u);
  await press('commit');
  assert.deepEqual(asked[2], { act: 'commit', message: 'Take Delamain out of the repo' });
  assert.equal(act('commit'), null);
  assert.equal(cleanOffer(model, nav).node, null);
  await press('forget');
  assert.deepEqual(asked[3], { act: 'forget' });
  assert.deepEqual(went, ['#start']);
});

void test('stealth mode opens only when the files left the main branch of GitHub', async () => {
  const { el, asked, went, nav, act, press } = page('C:/two', [
    FULL,
    stealth({ waiting: 0 }),
    stealth({ waiting: 0, onMain: 0 }),
  ]);
  nav.redraw();
  await tick();
  const pick = [...el.querySelectorAll('input')].find((one) => one.attrs.get('value') === 'stealth');
  pick.fire('change');
  assert.match(el.textContent, /They stay on this computer, out of git/u);
  await press('remove');
  assert.deepEqual(asked[1], { act: 'remove', way: 'stealth' });
  assert.match(el.textContent, /1,025 files of Delamain are still there/u);
  assert.equal(act('stealth').attrs.has('disabled'), true);
  await press('look');
  assert.deepEqual(asked[2], { act: 'look' });
  await press('stealth');
  assert.deepEqual(went, ['#health/private/set']);
});

for (const [what, more] of [
  ['with no GitHub remote', { github: false }],
  ['in stealth mode already', { private: { ticketRepo: 'you/notes' } }],
]) {
  void test(`a repo ${what} can only remove`, async () => {
    const { el, nav } = page(`C:/${what}`, [{ ...FULL, ...more }]);
    nav.redraw();
    await tick();
    assert.equal(el.querySelectorAll('input').length, 0);
    assert.match(el.textContent, /Remove Delamain/u);
  });
}

void test('what stops the clean-up is said, and the choice stays', async () => {
  const { el, nav, act, press } = page('C:/five', [FULL, { error: 'A run is live here.' }]);
  nav.redraw();
  await tick();
  await press('remove');
  const banner = el.querySelector('.banner');
  assert.equal(banner.dataset.tone, 'red');
  assert.match(banner.textContent, /A run is live here/u);
  assert.ok(act('remove'));
});

void test('a repo with no file of Delamain has nothing to offer', async () => {
  const { nav, model } = page('C:/six', [{ ...FULL, groups: [] }]);
  nav.redraw();
  await tick();
  assert.equal(cleanOffer(model, nav).node, null);
});
