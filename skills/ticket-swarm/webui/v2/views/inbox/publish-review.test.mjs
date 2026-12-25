import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { justSent, publishReview } from './publish-review.mjs';

const tick = () => new Promise((done) => setTimeout(done, 5));

const RECORD = {
  parent: 45,
  title: 'Retry failed card captures',
  name: 'retry-card-captures',
  body: '- Retry a failed capture',
  into: 'main',
  code: 'abc',
  tip: 't1',
  state: 'review',
  commits: [{ sha: '1', subject: 'Retry a failed card capture' }],
  files: [{ status: 'A', file: 'services/capture/retry.ts' }],
  findings: [],
};

const DATA = {
  record: RECORD,
  sharedRepo: 'acme/payments',
  stats: { 'services/capture/retry.ts': { added: 84, removed: 6 } },
  held: ['docs/MAP.md'],
  job: null,
};

let parent = 45;

function page(data) {
  parent += 1;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push([url, options?.body && JSON.parse(options.body)]);
    return { ok: true, json: async () => (options ? { ok: true } : data) };
  };
  const el = document.createElement('div');
  const went = [];
  const nav = { go: (hash) => went.push(hash), redraw: () => draw() };
  const draw = () => el.replaceChildren(publishReview(parent, nav));
  const show = async () => {
    draw();
    await tick();
  };
  const find = (words) => [...el.querySelectorAll('button')].find((one) => one.textContent.includes(words));
  const press = async (words) => {
    find(words).fire('click');
    await tick();
  };
  return { el, sent, went, show, find, press, at: parent };
}

void test('the review shows what colleagues see and what is held back', async () => {
  const s = page(DATA);
  await s.show();
  assert.match(s.el.textContent, /What your colleagues will see/u);
  assert.match(s.el.textContent, /acme\/payments/u);
  assert.match(s.el.textContent, /services\/capture\/retry\.ts\+84-6/u);
  assert.match(s.el.textContent, /Held back/u);
  assert.match(s.el.textContent, /docs\/MAP\.md/u);
  assert.match(s.el.textContent, /No ticket number, board link or private path found\./u);
  await s.press('Open the pull request');
  assert.deepEqual(s.sent.at(-2), ['/private/publish/approve', { parent: s.at, code: 'abc' }]);
});

void test('findings are a loud banner and approve is off', async () => {
  const s = page({ ...DATA, record: { ...RECORD, findings: [{ where: 'commit 1', what: '#46' }] } });
  await s.show();
  const banner = s.el.querySelector('.banner');
  assert.equal(banner.dataset.tone, 'red');
  assert.match(banner.textContent, /commit 1: #46/u);
  assert.equal(s.find('Open the pull request').attrs.has('disabled'), true);
});

void test('every edit prepares the review again', async () => {
  const s = page(DATA);
  await s.show();
  await s.press('Edit');
  const title = s.el.querySelector('input[name="title"]');
  title.value = 'Retry captures';
  title.fire('input');
  await s.press('Save and check again');
  const [url, body] = s.sent.findLast(([one]) => one === '/private/publish/prepare');
  assert.equal(url, '/private/publish/prepare');
  assert.deepEqual(body, {
    parent: s.at,
    title: 'Retry captures',
    name: 'retry-card-captures',
    body: '- Retry a failed capture',
  });
});

void test('a feature with no review yet prepares one by itself', async () => {
  const s = page({ ...DATA, record: null });
  await s.show();
  assert.ok(s.sent.some(([url]) => url === '/private/publish/prepare'));
  assert.equal(s.find('Open the pull request'), undefined);
});

void test('a check that failed says why and offers it again', async () => {
  const s = page({ ...DATA, record: null, job: { running: false, error: 'Children of #45 are still open: #47.' } });
  await s.show();
  assert.match(s.el.querySelector('.banner').textContent, /still open/u);
  assert.equal(s.sent.length, 1);
  await s.press('Check again');
  assert.ok(s.sent.some(([url]) => url === '/private/publish/prepare'));
});

void test('an approved review stays up and leads back to the map', async () => {
  const data = { ...DATA, record: { ...RECORD } };
  const s = page(data);
  await s.show();
  assert.equal(justSent(s.at), false);
  await s.press('Open the pull request');
  Object.assign(data.record, {
    state: 'published',
    tip: 't1',
    pushed: 't1',
    pr: { url: 'https://github.com/acme/payments/pull/3' },
  });
  await s.press('Check again');
  assert.equal(justSent(s.at), true);
  assert.match(s.el.textContent, /The pull request is open\./u);
  assert.match(s.el.textContent, /Open on GitHub/u);
  assert.equal(s.find('Not yet'), undefined);
  assert.ok(s.find('Back to the map'));
});
