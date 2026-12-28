import { FakeEl } from '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { drawInboxTray, plainAnswers, trayNotices } = await import('./inbox-tray.mjs');
const { onPetOpen } = await import('./pet-ask.mjs');
const { render } = await import('../views/inbox/inbox.mjs');

const answer = (label, action) => ({ letter: label.charAt(0), label, action });

void test('the tray sends the answers that are an action of the runner or of an orchestrator', () => {
  const allow = answer('Allow', { key: 'p1', action: 'allow', n: 2 });
  const back = answer('Bring back', { action: 'bring-back', parent: 1 });
  assert.deepEqual(plainAnswers({ kind: 'permission', answers: [allow] }), [allow]);
  assert.deepEqual(plainAnswers({ kind: 'orch', answers: [back] }), [back]);
});

void test('an answer that opens a page stays in the Inbox view', () => {
  const review = answer('Review PR', { url: 'https://github.com/owner/name/pull/1' });
  const later = answer('Later', { key: 'p1', action: 'later' });
  assert.deepEqual(plainAnswers({ kind: 'pr', answers: [review, later] }), [later]);
});

void test('a clean up asks first: the tray sends none of its answers', () => {
  const clean = answer('Clean up', { action: 'cleanup' });
  assert.deepEqual(plainAnswers({ kind: 'cleanup', answers: [clean] }), []);
});

void test('an item with no answer has none in the tray', () => {
  assert.deepEqual(plainAnswers({ kind: 'question' }), []);
});

const chatItem = {
  id: 'chat|t1|r1',
  kind: 'chat',
  chat: 't1',
  key: null,
  ticket: null,
  title: 'Set up the repo',
  reason: 'Keep the copies?',
  detail: 'Keep the copies?',
  at: '2026-12-08T10:00:00Z',
  deadline: null,
  answers: [{ letter: 'A', label: 'Keep', action: { id: 't1', ask: 'r1', answers: ['Keep'] } }],
};

const press = (el, label) =>
  el
    .all()
    .find((c) => c.tagName === 'BUTTON' && c.textContent.startsWith(label))
    .fire('click');

void test('a chat that asks is answered from the tray and from the Inbox view, or opened', (t) => {
  const [sent, opened] = [[], []];
  onPetOpen(
    (id) => opened.push(id),
    () => false,
  );
  const post = (route, body) => {
    sent.push([route, body]);
    return Promise.resolve(true);
  };
  const tray = new FakeEl('div');
  tray.hidePopover = () => {};
  const draw = () => drawInboxTray(tray, modelOf(chatItem), { post });
  const view = viewOf(t, chatItem);
  draw();
  press(tray, 'Open the chat');
  press(tray, 'Keep');
  press(view, 'Open the chat');
  assert.deepEqual(sent, [['/pet/answer', { id: 't1', ask: 'r1', answers: ['Keep'] }]]);
  assert.deepEqual(opened, ['t1', 't1']);
});

const PR_URL = 'https://github.com/owner/name/pull/1';

const prItem = (demo) => ({
  id: 'p267|pr',
  kind: 'pr',
  key: 'p267',
  ticket: null,
  title: 'The proof feature',
  reason: 'All 3 tickets are done.',
  detail: PR_URL,
  at: '2026-12-08T10:00:00Z',
  deadline: null,
  answers: [
    { letter: 'A', label: 'See proof', action: { proof: { parent: 267, milestone: 'pr' } } },
    { letter: 'B', label: 'Review PR', action: { url: PR_URL } },
  ],
  demo,
});

const modelOf = (item) => ({ inbox: [item], features: [], loose: [], webui: {}, run: null, answeredAt: null });

function trayOf(item) {
  const tray = new FakeEl('div');
  tray.hidePopover = () => {};
  drawInboxTray(tray, modelOf(item), { post: () => Promise.resolve(true) });
  return tray;
}

function viewOf(t, item, go = () => {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  FakeEl.prototype.scrollIntoView = () => {};
  const el = new FakeEl('main');
  const nav = { query: { item: item.id }, redraw: () => {}, go, post: () => Promise.resolve(true) };
  render(el, modelOf(item), nav);
  return el;
}

const ctas = (el) =>
  el
    .all()
    .filter((c) => c.tagName === 'BUTTON' || c.tagName === 'A')
    .map((c) => ['See proof', 'Review PR'].find((label) => c.textContent.trim().startsWith(label)))
    .filter(Boolean);

void test('the PR item of the Inbox view has "See proof" (A), then "Review PR" (B)', (t) => {
  const el = viewOf(t, prItem(null));
  assert.deepEqual(ctas(el), ['See proof', 'Review PR']);
  const letters = el.querySelectorAll('[data-answer]').map((b) => b.getAttribute('data-answer'));
  assert.deepEqual(letters.slice(0, 2), ['A', 'B']);
});

void test('the PR item of the tray has "See proof", then "Review PR"', () => {
  assert.deepEqual(ctas(trayOf(prItem('PASS'))), ['See proof', 'Review PR']);
});

for (const [demo, shows] of [
  ['running', 'Demonstrating…'],
  ['PASS', 'Passed'],
  ['GAPS', 'Gaps'],
  ['BLOCKED', 'Blocked'],
]) {
  void test(`the PR item shows "${shows}" in the Inbox view for the demo ${demo}`, (t) => {
    assert.ok(viewOf(t, prItem(demo)).textContent.includes(shows));
  });

  void test(`the PR item shows "${shows}" in the tray for the demo ${demo}`, () => {
    assert.ok(trayOf(prItem(demo)).textContent.includes(shows));
  });
}

void test('a PR item with no demo shows no verdict and no "Demonstrating…"', (t) => {
  for (const el of [viewOf(t, prItem(null)), trayOf(prItem(null))]) {
    assert.doesNotMatch(el.textContent, /Demonstrating|Passed|Gaps|Blocked|null/u);
  }
});

const human = {
  id: 'p267|human-276',
  kind: 'human',
  key: 'p267',
  ticket: 276,
  title: 'Look at the proof',
  reason: 'This ticket waits for you.',
  detail: 'A proof of #267 (human-276) is ready to look at.',
  at: '2026-12-08T10:00:00Z',
  deadline: null,
  answers: [{ letter: 'S', label: 'See proof', action: { proof: { parent: 267, milestone: 'human-276' } } }],
};

for (const [name, item, hash] of [
  ['PR', prItem('PASS'), '#feature/267?lens=demo'],
  ['Human', human, '#feature/267?lens=demo&at=human-276'],
]) {
  void test(`"See proof" of the ${name} item goes to the demo of the feature, not to a new tab`, (t) => {
    const [tabs, went] = [[], []];
    window.open = (url) => tabs.push(url);
    const el = viewOf(t, item, (to) => went.push(to));
    el.all()
      .find((c) => c.tagName === 'BUTTON' && c.textContent.startsWith('See proof'))
      .fire('click');
    assert.deepEqual(tabs, []);
    assert.deepEqual(went, [hash]);
  });
}

const NOW = new Date('2026-12-08T11:30:00');
const at = (hours) => new Date(NOW.getTime() + hours * 3600e3).toISOString();

void test('the tray lists the features merged in the last day and the optimizers at work, minus what was read', () => {
  const now = NOW.getTime();
  const tray = {
    shipped: [
      { n: 189, title: 'Login', total: 2, rounds: 11, costUsd: 8.2, closedAt: at(-2) },
      { n: 150, title: 'Old', total: 1, rounds: 1, costUsd: 1, closedAt: at(-30) },
    ],
    hive: { optimizers: [{ key: 'p201', ticket: 200, trigger: 'rounds', reason: 'Ran 5 rounds', since: at(-1) }] },
  };
  const notices = trayNotices(tray, { now });
  assert.deepEqual(
    notices.map((n) => [n.title, n.sub, n.href]),
    [
      ['Optimizer is looking at #200', 'Ran 5 rounds · No action needed', '#feature/201'],
      ['#189 merged', 'Login · 2 tickets · 11 rounds · $8.20', '#feature/189'],
    ],
  );
  assert.deepEqual(
    trayNotices(tray, { now, readAt: Date.parse(at(-1.5)) }).map((n) => n.id),
    ['optimizer-p201-200'],
  );
});

const merged = (n, closedAt) => ({ n, title: `Feature ${n}`, total: 2, rounds: 1, costUsd: 1, closedAt });

function viewWith(t, model, item) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  FakeEl.prototype.scrollIntoView = () => {};
  const el = new FakeEl('main');
  const nav = {
    query: item ? { item: item.id } : {},
    redraw: () => {},
    go: () => {},
    post: () => Promise.resolve(true),
  };
  render(el, model, nav);
  return el;
}

void test('trayNotices is also exported by the notices module', async () => {
  const mod = await import('../views/inbox/notices.mjs');
  assert.equal(mod.trayNotices, trayNotices);
  assert.equal(typeof mod.storedReadAt, 'function');
  assert.equal(typeof mod.markRead, 'function');
});

void test('the Inbox view draws the notices after the detail, and with none it does not', (t) => {
  const now = Date.now();
  const model = { ...modelOf(prItem(null)), shipped: [merged(901, new Date(now - 1000).toISOString())] };
  const text = viewWith(t, model, prItem(null)).textContent;
  assert.match(text, /For information/u);
  assert.ok(text.indexOf('For information') > text.indexOf('The proof feature'));
  assert.match(text, /#901 merged/u);
  assert.doesNotMatch(viewWith(t, modelOf(prItem(null)), prItem(null)).textContent, /For information|Mark all read/u);
});

void test('the Inbox view draws the notices under "Nothing needs you"', (t) => {
  const model = {
    ...modelOf(prItem(null)),
    inbox: [],
    shipped: [merged(902, new Date(Date.now() - 1000).toISOString())],
  };
  const text = viewWith(t, model, null).textContent;
  assert.match(text, /Nothing needs you/u);
  assert.match(text, /For information/u);
  assert.match(text, /#902 merged/u);
});

void test('Mark all read empties the notices of the view and of the tray', (t) => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  t.after(() => delete globalThis.localStorage);
  const model = {
    ...modelOf(prItem(null)),
    inbox: [],
    shipped: [merged(903, new Date(Date.now() - 1000).toISOString())],
  };
  const el = viewWith(t, model, null);
  const read = el.all().find((c) => c.tagName === 'BUTTON' && c.textContent.trim() === 'Mark all read');
  assert.ok(read, 'the view has Mark all read');
  const stamp = Date.now() + 5;
  t.mock.method(Date, 'now', () => stamp);
  read.fire('click');
  assert.ok(Number([...store.values()][0]) > 0, 'the read time is stored');
  const again = viewWith(t, model, null);
  assert.doesNotMatch(again.textContent, /#903 merged|For information/u);
  const tray = new FakeEl('div');
  tray.hidePopover = () => {};
  drawInboxTray(tray, model, { post: () => Promise.resolve(true) });
  assert.doesNotMatch(tray.textContent, /#903 merged/u);
});
