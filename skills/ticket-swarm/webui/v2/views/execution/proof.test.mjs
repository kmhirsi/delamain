import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { agreedName, contractOf, demoBadge, demoHref, proofDiff, proofModel, proofOf, shotsOf, videosOf } =
  await import('./proof.mjs');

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
      planned: 'Tier 2',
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

function serve({ down = false } = {}) {
  const calls = [];
  globalThis.fetch = (url) => {
    const { pathname } = new URL(url, 'http://127.0.0.1');
    calls.push(pathname);
    const file = /^\/proof\/p267\/pr-(?<attempt>[12])\/(?<name>[^/]+)$/u.exec(pathname)?.groups;
    let data = null;
    if (pathname === '/proofs' && !down) {
      data = { pr: [summaryOf(2), summaryOf(1)] };
    } else if (file?.name === 'proof.json') {
      data = proof(Number(file.attempt));
    } else if (file) {
      data = TRANSCRIPTS[file.name] ?? null;
    }
    const text = typeof data === 'string' ? data : JSON.stringify(data ?? { error: 'It is down.' });
    return Promise.resolve({
      ok: data !== null,
      status: data === null ? 404 : 200,
      json: () => Promise.resolve(JSON.parse(text)),
      text: () => Promise.resolve(text),
    });
  };
  return calls;
}

const reads = (at, stamp = '1') =>
  new Promise((resolve) => {
    proofOf(at, { stamp, again: () => resolve(proofOf(at, { stamp, again: () => {} })) });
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

void test('a proof is read once for each stamp, and says that it loads until then', async () => {
  const calls = serve();
  const at = { parent: 267, milestone: 'pr' };
  assert.equal(proofOf(at, { stamp: '1', again: () => {} }).loading, true);
  const got = await reads({ ...at, attempt: 2 });
  assert.equal(got.loading, false);
  assert.equal(got.proof.attempt, 2);
  assert.deepEqual(
    got.list.map((one) => one.attempt),
    [2, 1],
  );
  const before = calls.length;
  proofOf({ ...at, attempt: 2 }, { stamp: '1', again: () => {} });
  assert.equal(calls.length, before, 'the same stamp asks nothing');
  await reads({ ...at, attempt: 2 }, '2');
  assert.ok(calls.length > before, 'a new stamp asks again');
});

void test('an attempt that is asked for is the one that is read', async () => {
  const calls = serve();
  const got = await reads({ parent: 267, milestone: 'pr', attempt: 1 });
  assert.equal(got.proof.attempt, 1);
  assert.ok(calls.includes('/proof/p267/pr-1/proof.json'));
});

void test('a proof that cannot be read says why', async () => {
  serve({ down: true });
  const got = await reads({ parent: 267, milestone: 'human-9' });
  assert.match(got.error, /It is down/u);
  assert.equal(got.proof, undefined);
});

void test('the pictures of a scenario pair by name, and one that is alone stays alone', () => {
  const [row] = proofModel({
    ...proof(),
    scenarios: [
      {
        id: 's1',
        before: side(['list-before.png', 'gone-before.png']),
        after: side(['list-after.png', 'new-after.png', 'walk.webm']),
      },
    ],
  });
  const pairs = shotsOf(row).map(({ before, after }) => [before?.name ?? null, after?.name ?? null]);
  assert.deepEqual(pairs, [
    ['list-before.png', 'list-after.png'],
    [null, 'new-after.png'],
    ['gone-before.png', null],
  ]);
  assert.deepEqual(
    videosOf(row).map((video) => video.url),
    ['/proof/p267/pr-2/walk.webm'],
  );
});

void test('a scenario with no video after has the one from before', () => {
  const [row] = proofModel({ ...proof(), scenarios: [{ before: side(['old.webm']), after: side(['a.png']) }] });
  assert.deepEqual(
    videosOf(row).map((video) => video.name),
    ['old.webm'],
  );
});

void test('the transcripts of a scenario show as one diff, and a scenario with none has no diff', async () => {
  serve();
  const [shots, lines] = proofModel(proof());
  const diff = await proofDiff(lines);
  assert.match(diff.textContent, /- only-the-old-line/u);
  assert.match(diff.textContent, /\+ only-the-new-line/u);
  assert.equal(await proofDiff(shots), null);
});

void test('the link of a proof opens the Demo tab at its milestone and attempt', () => {
  assert.equal(demoHref({ parent: 267, milestone: 'pr' }), '#feature/267?lens=demo');
  assert.equal(
    demoHref({ parent: 267, milestone: 'human-276', attempt: 2 }),
    '#feature/267?lens=demo&at=human-276&attempt=2',
  );
});

void test('the badge says the verdict, and there is none before a demo', () => {
  assert.equal(demoBadge('GAPS').textContent, 'Gaps');
  assert.equal(demoBadge('running').textContent, 'Demonstrating…');
  assert.equal(demoBadge(null), null);
});

void test('a proof without contract has no agreed things and rows with an empty list', () => {
  assert.equal(contractOf(proof()), null);
  assert.deepEqual(
    proofModel(proof()).map((row) => row.agreed),
    [[], []],
  );
});

void test('a contract gives the count shown and the agreed items of each scenario', () => {
  const contract = [
    { key: 'place:inbox', status: 'shown', scenario: 's1' },
    { key: 'way:inbox>card', status: 'differs', note: 'Slow', scenario: 's1' },
    { key: 'screen:board', status: 'not-shown', scenario: 's2' },
  ];
  const given = { ...proof(), contract };
  assert.deepEqual({ ...contractOf(given), items: undefined }, { total: 3, shown: 1, items: undefined });
  const [first, second] = proofModel(given).map((row) => row.agreed.map((a) => a.name));
  assert.deepEqual(first, ['Place inbox', 'Way inbox to card']);
  assert.deepEqual(second, ['Screen board']);
  assert.equal(agreedName('thing'), 'thing');
});
