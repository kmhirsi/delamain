// The Proof viewer pop-up: the rows it draws, what it shows, its buttons and how it closes.
import { FakeEl, buttonOf } from '../v2/views/agents/agent-test-dom.mjs';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

// The fake DOM has no <dialog> methods, no scrolling and no document listeners.
Object.assign(FakeEl.prototype, {
  showModal() {
    this.modal = true;
    this.setAttribute('open', '');
  },
  show() {
    this.setAttribute('open', '');
  },
  close() {
    if (this.hasAttribute('open')) {
      this.removeAttribute('open');
      this.fire('close');
    }
  },
  scrollIntoView() {},
});

const onDocument = new Map();
document.addEventListener = (type, listener) => {
  onDocument.set(type, [...(onDocument.get(type) ?? []), listener]);
};
document.removeEventListener = (type, listener) => {
  onDocument.set(
    type,
    (onDocument.get(type) ?? []).filter((l) => l !== listener),
  );
};

const { proofModel, openProof } = await import('../v2/views/inbox/proof-viewer.mjs');

const side = (files, status = 'shown') => ({ status, files, text: '' });

const proof = (attempt = 2) => ({
  version: 1,
  parent: 267,
  milestone: 'pr',
  attempt,
  head: 'abc1234def5678',
  base: '0000000aaaaaaa',
  startedAt: '2026-12-08T10:00:00Z',
  endedAt: '2026-12-08T10:05:00Z',
  verdict: 'GAPS',
  reason: null,
  scenarios: [
    {
      id: 's1',
      story: 'I export the board as a file',
      title: 'Export',
      before: side(['export-before.png'], 'not-present'),
      after: side(['export-after.png', 'walkthrough.webm']),
    },
    {
      id: 's2',
      story: 'I list the boards on the command line',
      title: 'List',
      before: side(['list-before.txt']),
      after: side(['list-after.txt']),
    },
  ],
  gaps: [
    {
      id: 'g1',
      story: 'I export on a phone',
      problem: 'The export button is off the screen',
      evidence: 'phone-after.png',
      size: 'small',
      planned: 'Sonnet',
    },
  ],
});

const TRANSCRIPTS = {
  'list-before.txt': '$ boards list\nexit 0\nonly-the-old-line\n',
  'list-after.txt': '$ boards list\nexit 0\nonly-the-new-line\n',
};

const summaryOf = (attempt) => ({
  milestone: 'pr',
  attempt,
  running: false,
  verdict: 'GAPS',
  reason: null,
  head: 'abc1234def5678',
  base: '0000000aaaaaaa',
  startedAt: '2026-12-08T10:00:00Z',
  endedAt: '2026-12-08T10:05:00Z',
  scenarios: 2,
  gaps: 1,
});

/** The proof routes of the server; returns the calls. */
function serve() {
  const calls = [];
  globalThis.fetch = (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://127.0.0.1');
    const method = options.method ?? 'GET';
    calls.push({
      key: `${method} ${pathname}`,
      body: options.body ? JSON.parse(options.body) : Object.fromEntries(searchParams),
    });
    const file = /^\/proof\/p267\/pr-(?<attempt>[12])\/(?<name>[^/]+)$/u.exec(pathname)?.groups;
    let data = null;
    if (pathname === '/proofs') {
      data = { pr: [summaryOf(2), summaryOf(1)] };
    } else if (pathname === '/demo') {
      data = { parent: 267, milestone: 'pr' };
    } else if (file?.name === 'proof.json') {
      data = proof(Number(file.attempt));
    } else if (file) {
      data = TRANSCRIPTS[file.name] ?? null;
    }
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    return Promise.resolve({
      ok: data !== null,
      status: data === null ? 404 : 200,
      json: () => Promise.resolve(JSON.parse(text)),
      text: () => Promise.resolve(text),
    });
  };
  return calls;
}

/** Waits until the fake answers are read and drawn. */
const drain = () => new Promise((resolve) => setTimeout(resolve, 20));

async function open(args = { parent: 267, milestone: 'pr' }) {
  const calls = serve();
  await openProof(args);
  await drain();
  return calls;
}

const body = () => document.body;
const attr = (el, name) => el.getAttribute(name) ?? el[name] ?? '';
const sources = (tag) =>
  body()
    .all()
    .filter((el) => el.tagName === tag)
    .map((el) => attr(el, 'src'));

/** True while the viewer is on the page: attached, not hidden, and an open <dialog> if it is one. */
const shown = () =>
  body().children.some(
    (el) =>
      !el.hidden &&
      el.textContent.includes('I export the board as a file') &&
      (el.tagName !== 'DIALOG' || el.hasAttribute('open')),
  );

beforeEach(() => {
  for (const el of body().children) {
    el.close();
  }
  body().replaceChildren();
});

void test('proofModel gives one row for each scenario, in order, with its story and files', () => {
  const rows = proofModel(proof());
  assert.equal(rows.length, 2);
  const [first, second] = rows.map((row) => JSON.stringify(row));
  for (const word of ['I export the board as a file', 'export-before.png', 'export-after.png', 'walkthrough.webm']) {
    assert.ok(first.includes(word), `row 1 has ${word}`);
  }
  assert.match(first, /not[- ]present/iu);
  for (const word of ['I list the boards on the command line', 'list-before.txt', 'list-after.txt']) {
    assert.ok(second.includes(word), `row 2 has ${word}`);
  }
  assert.doesNotMatch(second, /not[- ]present/iu);
});

void test('proofModel gives no row for a proof with no scenario', () => {
  assert.deepEqual(proofModel({ ...proof(), verdict: 'BLOCKED', reason: 'no app', scenarios: [], gaps: [] }), []);
});

void test('the viewer shows the header, each story and the gaps of the newest attempt', async () => {
  const calls = await open();
  const text = body().textContent;
  assert.ok(shown(), 'the viewer is open');
  for (const word of ['267', 'abc1234', 'GAPS', 'I export the board as a file', 'I list the boards']) {
    assert.ok(text.includes(word), `shows ${word}`);
  }
  assert.ok(text.includes('The export button is off the screen'), 'shows the gap');
  assert.match(text, /not present before/iu);
  assert.ok(buttonOf(body(), 'Demonstrate now'), 'has Demonstrate now');
  assert.ok(calls.some((c) => c.key === 'GET /proof/p267/pr-2/proof.json'));
});

void test('the viewer shows images, a video player and the lines of both transcripts', async () => {
  await open();
  const images = sources('IMG');
  for (const name of ['export-before.png', 'export-after.png']) {
    assert.ok(
      images.some((src) => src.includes(`p267/pr-2/${name}`)),
      `image ${name}`,
    );
  }
  const videos = [...sources('VIDEO'), ...sources('SOURCE')];
  assert.ok(
    videos.some((src) => src.includes('p267/pr-2/walkthrough.webm')),
    'video',
  );
  const text = body().textContent;
  assert.ok(text.includes('only-the-old-line'), 'the line that went');
  assert.ok(text.includes('only-the-new-line'), 'the line that came');
});

void test('openProof with an attempt shows that attempt', async () => {
  const calls = await open({ parent: 267, milestone: 'pr', attempt: 1 });
  assert.ok(calls.some((c) => c.key === 'GET /proof/p267/pr-1/proof.json'));
  assert.ok(sources('IMG').some((src) => src.includes('p267/pr-1/export-after.png')));
});

void test('"Demonstrate now" starts a demo of this milestone', async () => {
  const calls = await open();
  buttonOf(body(), 'Demonstrate now').fire('click');
  await drain();
  const posted = calls.filter((c) => c.key === 'POST /demo');
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0].body, { parent: 267, at: 'pr' });
});

void test('Escape closes the viewer', async () => {
  await open();
  const [root] = body().children;
  let prevented = false;
  const event = {
    key: 'Escape',
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {},
  };
  for (const el of [root, ...root.all()]) {
    el.fire('keydown', event);
  }
  for (const listener of onDocument.get('keydown') ?? []) {
    listener({ type: 'keydown', target: root, ...event });
  }
  // The browser closes a modal <dialog> on Escape itself.
  if (!prevented && root.modal) {
    root.fire('cancel');
    root.close();
  }
  assert.equal(shown(), false);
});

void test('a click on the backdrop closes the viewer', async () => {
  await open();
  const [root] = body().children;
  const backdrops = root.all().filter((el) => el.className.includes('backdrop'));
  for (const el of [root, ...backdrops]) {
    // A point outside every box, for a handler that compares the click with the dialog box.
    el.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400 });
    el.fire('click', { target: el, clientX: 5, clientY: 5 });
  }
  assert.equal(shown(), false);
});
