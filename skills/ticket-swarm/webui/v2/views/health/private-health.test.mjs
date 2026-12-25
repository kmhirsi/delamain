import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { privateHealth } from './private-health.mjs';

const tick = () => new Promise((done) => setTimeout(done, 5));

const STATUS = {
  sharedRepo: 'acme/payments',
  ticketRepo: 'you/payments-notes',
  backup: { at: new Date(Date.now() - 4 * 60e3).toISOString(), ok: true },
  coAuthor: true,
  lag: { behind: 31, added: ['services/refunds/'] },
  files: [
    { path: 'CLAUDE.md', kind: 'theirs' },
    { path: 'docs/MAP.md', kind: 'private' },
    { path: 'GLOSSARY.md', kind: 'missing' },
  ],
  rows: [
    { id: 'ignored', ok: true, title: 'Your files are ignored on this machine only', detail: null },
    { id: 'hook', ok: false, title: 'The pre-push check is missing', detail: 'npm install.', fix: 'guards' },
  ],
};

function page(root) {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    asked.push([url, options?.body && JSON.parse(options.body)]);
    return { ok: true, json: async () => (options ? { ok: true } : STATUS) };
  };
  const drafts = [];
  const model = { webui: { root, private: { sharedRepo: 'acme/payments' } } };
  const el = document.createElement('div');
  const nav = {
    draft: (text) => drafts.push(text),
    redraw: () => el.replaceChildren(...privateHealth(model, nav).nodes),
  };
  const press = async (words) => {
    [...el.querySelectorAll('button')].find((one) => one.textContent.includes(words)).fire('click');
    await tick();
  };
  return { el, asked, drafts, nav, press };
}

void test('private health shows your files, what is kept out and the loud warnings', async () => {
  const { el, asked, drafts, nav, press } = page('C:/a');
  nav.redraw();
  await tick();
  assert.match(el.textContent, /saved to you\/payments-notes 4 min ago/u);
  assert.match(el.textContent, /Your map is 31 commits behind the code/u);
  assert.equal(el.querySelectorAll('[role="alert"]').length, 2);
  await press('Update my map');
  assert.match(drafts[0], /services\/refunds\//u);
  await press('Put the check back');
  await press('Turn off');
  assert.deepEqual(
    asked.filter(([, body]) => body),
    [
      ['/private/guards', {}],
      ['/private/co-author', { on: false }],
    ],
  );
});

void test('outside private mode health has nothing to add', () => {
  assert.deepEqual(privateHealth({ webui: {} }, {}).nodes, []);
});
