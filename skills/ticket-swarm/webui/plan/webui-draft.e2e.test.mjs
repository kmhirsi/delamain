// Publish a draft, make a quick ticket and ask for its warnings through the whole Web UI (SPEC 5.5, 5.12), with a fake
// tracker behind `exec`; the health score after a tracker write. The functions alone are in webui-draft.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { saveLessons, setStatus } from '../insights/webui-lessons.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import {
  QUICK,
  WARN,
  WARN_BODY,
  assertPublished,
  draft,
  failCreate,
  git,
  leanImpact,
  ok,
  publishBody,
  refused,
  rootDir,
  webui,
} from '../../fixtures/draft-harness.mjs';

void test('POST /plan/publish creates the draft on the board and answers with the numbers', async (t) => {
  const { tracker, post, session } = await webui(t);
  const got = await post('/plan/publish', publishBody(session()));
  ok(got);
  assertPublished(tracker, draft(), got.body);
});

void test('POST /plan/publish after an edit and a drop creates the merged draft', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  const change = async (fields) => ok(await post('/plan/edit', { id, ...fields }));
  await change({ ticket: 'b', drop: true });
  await change({ ticket: 'c', edit: { title: 'Show the new layout', model: 'Tier 2', blockedBy: [] } });
  await change({ ticket: 'a', edit: { body: 'edited-body-a', blockedBy: ['c'] } });
  assert.deepEqual(tracker.writes, [], 'an edit writes nothing to the tracker');
  const got = await post('/plan/publish', publishBody(id));
  ok(got);
  const [c, a] = draft().tickets;
  const tickets = [
    { ...c, title: 'Show the new layout', model: 'Tier 2', blockedBy: [] },
    { ...a, body: 'edited-body-a', blockedBy: ['c'] },
  ];
  assertPublished(tracker, { ...draft(), tickets }, got.body);
  assert.deepEqual(tracker.byTitle('Load the layout'), [], 'the dropped ticket is not made');
});

void test('POST /plan/publish adds the kept map tickets, each blocked by every feature ticket', async (t) => {
  const { tracker, post, session } = await webui(t);
  const files = [...leanImpact().files, { change: 'new', path: 'src/rooms.mjs', tickets: ['a'], ok: true }];
  const ways = [{ from: 'plan', to: 'board', change: 'new' }];
  const id = session({ impact: { ...leanImpact(), files, ways } });
  ok(await post('/plan/map-ticket', { id, ticket: 'map-design' }));
  refused(await post('/plan/map-ticket', { id, ticket: 'a' }));
  const got = await post('/plan/publish', publishBody(id));
  ok(got);
  const ids = draft().tickets.map((ticket) => ticket.id);
  const code = {
    id: 'map-code',
    title: 'Refresh the Codebase map (docs/MAP.md)',
    body: '- [ ] docs/MAP.md names src/rooms.mjs',
    model: 'Tier 1',
    blockedBy: ids,
  };
  assertPublished(tracker, { ...draft(), tickets: [...draft().tickets, code] }, got.body);
  assert.deepEqual(tracker.byTitle('Recapture the Design map'), [], 'the dropped map ticket is not made');
});

void test('POST /plan/publish says what was created on a failure, and a retry makes no duplicates', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  tracker.fail = failCreate('Load the layout');
  const first = await post('/plan/publish', publishBody(id));
  assert.ok(first.status >= 400, `the failure is an error: ${first.status}`);
  assert.equal(tracker.issues.size, 2);
  for (const n of tracker.issues.keys()) {
    assert.match(first.text, new RegExp(`\\b${n}\\b`, 'u'), `the answer names #${n}`);
  }
  // The session keeps what was made, so the page sends the same request again.
  const second = await post('/plan/publish', publishBody(id));
  ok(second);
  assertPublished(tracker, draft(), second.body);
});

void test('POST /plan/publish a second time writes nothing more', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  ok(await post('/plan/publish', publishBody(id)));
  const writes = tracker.writes.length;
  const again = await post('/plan/publish', publishBody(id));
  ok(again);
  assert.equal(tracker.writes.length, writes);
  assertPublished(tracker, draft(), again.body);
});

void test('POST /plan/publish without a confirmation writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  refused(await post('/plan/publish', { id }));
  refused(await post('/plan/publish', { id, confirm: false }));
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish of a tree with an open node writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const open = { id: 'q1', question: 'Which room?', status: 'asking', answer: null, after: [] };
  const asking = session({ state: 'asking', decisions: [open] });
  const done = session({ decisions: [open] });
  for await (const id of [asking, done]) {
    refused(await post('/plan/publish', publishBody(id)));
  }
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish from another origin writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const body = publishBody(session());
  refused(await post('/plan/publish', body, { origin: 'http://evil.example' }));
  refused(await post('/plan/publish', body, { 'content-type': 'text/plain' }));
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish with a bad draft writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const [, a, b] = draft().tickets;
  const bad = [
    null,
    { ...draft(), title: '' },
    { ...draft(), tickets: [] },
    { ...draft(), tickets: [{ ...a, model: 'gpt' }] },
    { ...draft(), tickets: [{ ...a, blockedBy: ['nope'] }] },
    {
      ...draft(),
      tickets: [
        { ...a, blockedBy: ['b'] },
        { ...b, blockedBy: ['a'] },
      ],
    },
  ];
  const unknown = publishBody('no-such-session');
  refused(await post('/plan/publish', { confirm: true }));
  refused(await post('/plan/publish', unknown));
  for await (const wanted of bad) {
    const id = session({ draft: wanted });
    refused(await post('/plan/publish', publishBody(id)));
  }
  assert.deepEqual(tracker.writes, []);
});

void test('POST /ticket/quick makes one ticket with its title, text and planned model', async (t) => {
  const { tracker, post } = await webui(t);
  const got = await post('/ticket/quick', { ...QUICK, confirm: true });
  ok(got);
  assert.equal(tracker.issues.size, 1);
  const [issue] = tracker.byTitle(QUICK.title);
  assert.ok(issue, 'the ticket has the title');
  assert.ok(issue.body.includes('quick-body-marker'), 'the ticket has the text');
  assert.equal(issue.planned, 'tier 2');
  assert.equal(issue.parent, null);
  assert.match(got.text, new RegExp(`\\b${issue.number}\\b`, 'u'), 'the answer names the new issue');
});

void test('POST /ticket/quick refuses a bad title or model and writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  for await (const change of [{ title: '' }, { title: '   ' }, { title: undefined }, { model: 'gpt' }, { model: '' }]) {
    refused(await post('/ticket/quick', { ...QUICK, confirm: true, ...change }));
  }
  assert.deepEqual(tracker.writes, []);
});

void test('POST /ticket/quick from another origin writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  refused(await post('/ticket/quick', { ...QUICK, confirm: true }, { origin: 'http://evil.example' }));
  assert.deepEqual(tracker.writes, []);
});

// --- the live warnings of the quick ticket form ---

const SEAM_KINDS = new Set(['no-seam', 'empty-seam', 'docs-only']);

void test('POST /ticket/warnings gives the warnings of the ticket, lessons included, and writes nothing', async (t) => {
  const { tracker, root, home, post } = await webui(t);
  saveLessons({
    root,
    home,
    lessons: [
      {
        id: 'seam-lesson',
        title: 'Test seam is vague',
        evidence: 'Three tickets had no test seam (evidence-seam).',
        tickets: [201, 202],
        scope: 'repo',
        metric: 'firstPass',
        before: 0.3,
        action: 'Write the test seam first.',
      },
    ],
  });
  setStatus({ root, home, id: 'seam-lesson', status: 'applied' });
  const got = await post('/ticket/warnings', WARN);
  ok(got);
  const { warnings: list } = got.body;
  assert.ok(
    list.some((w) => w.kind === 'no-seam' && w.text === 'No test seam'),
    'the seam warning is there',
  );
  assert.ok(
    list.some((w) => w.kind === 'lesson' && w.lesson === 'Test seam is vague'),
    'the applied lesson is there',
  );
  assert.deepEqual(tracker.writes, []);
});

void test('POST /ticket/warnings with Tests: none gives no seam warning', async (t) => {
  const { post } = await webui(t);
  const got = await post('/ticket/warnings', { ...WARN, body: `${WARN_BODY}\n\nTests: none` });
  ok(got);
  assert.deepEqual(
    got.body.warnings.filter((w) => SEAM_KINDS.has(w.kind)),
    [],
  );
});

void test('POST /ticket/warnings from another origin is refused and writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  refused(await post('/ticket/warnings', WARN, { origin: 'http://evil.example' }));
  assert.deepEqual(tracker.writes, []);
});

/** The recorded data of `root` with a health result of this score. */
function recordHealth(root, score) {
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...data, health: { checks: [], score, blocking: 0 } }));
}

/** The health score of the first model of a new event stream; undefined when none comes within `ms`. */
async function shownScore(url, ms = 5000) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  try {
    const response = await fetch(`${url}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const end = text.indexOf('\n\n');
      if (end !== -1) {
        return JSON.parse(text.slice('data: '.length, end)).health?.score;
      }
    }
    throw new Error('the event stream ended with no model');
  } catch (error) {
    // A busy machine may send no model in time: the caller asks again until its own end.
    if (abort.signal.aborted) {
      return undefined;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Waits until the Web UI shows the health score; fails after `ms`. */
async function untilScore(url, score, ms) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    if ((await shownScore(url, Math.max(end - Date.now(), 100))) === score) {
      return;
    }
    assert.ok(Date.now() < end, `the health score ${score} did not show within ${ms} ms`);
    await sleep(50);
  }
}

for (const route of ['/plan/publish', '/ticket/quick']) {
  void test(`the Web UI shows a fresh health result after ${route}`, { timeout: 90e3 }, async (t) => {
    const root = rootDir(t);
    recordHealth(root, 11);
    const { url, post, session } = await webui(t, root);
    await untilScore(url, 11, 60e3);
    recordHealth(root, 77);
    ok(await post(route, route === '/plan/publish' ? publishBody(session()) : { ...QUICK, confirm: true }));
    // Shorter than the age (10 s) at which the server reads the health result again by itself.
    await untilScore(url, 77, 8000);
  });
}

// --- the unit of a ticket ---

const unitLines = (body) => body.split(/\r?\n/u).filter((l) => /^unit:/iu.test(l));

void test('POST /plan/publish writes the "Unit:" line of a draft ticket with a unit', async (t) => {
  const { tracker, post, session } = await webui(t);
  const [, a, b] = draft().tickets;
  const id = session({ draft: { ...draft(), tickets: [{ ...a, unit: 'ui' }, b] } });
  ok(await post('/plan/publish', publishBody(id)));
  assert.deepEqual(unitLines(tracker.byTitle(a.title)[0].body), ['Unit: ui']);
  assert.equal(tracker.byTitle(b.title)[0].body, `${b.body}\n\nContract: docs/mockups/p501/contract.md`);
});
// --- the mockup gate (SPEC 5.12) ---
const MOCK_SCREENS = JSON.stringify([
  { id: 'map', title: 'Map', view: 'map', width: 1440, fixture: 'f/map', exists: true },
]);
const mockDecisions = () => [{ id: 'screens', question: 'Screens', status: 'settled', answer: MOCK_SCREENS }];

void test('POST /plan/publish refuses an unapproved mockup unless withoutMockups', async (t) => {
  const { post, session, tracker } = await webui(t);
  const id = session({ decisions: mockDecisions(), approved: {} });
  refused(await post('/plan/publish', publishBody(id)));
  assert.equal(tracker.issues.size, 0);
  ok(await post('/plan/publish', { ...publishBody(id), withoutMockups: true }));
});

void test('POST /plan/publish refuses approved mockups while a lens is not signed off, unless withoutMockups', async (t) => {
  const { post, session, tracker } = await webui(t);
  const impact = { story: { text: '', category: '', stories: [] }, places: [], ways: [], files: [], interfaces: [] };
  const id = session({
    decisions: mockDecisions(),
    approved: { map: 1 },
    impact,
    signoff: { story: true, code: true },
  });
  const out = await post('/plan/publish', publishBody(id));
  refused(out);
  assert.match(out.text, /lens is not signed off: ui/u);
  assert.equal(tracker.issues.size, 0);
  ok(await post('/plan/publish', { ...publishBody(id), withoutMockups: true }));
});

// --- the contract of every plan (SPEC 5.12) ---

/** The files of `branch` under `dir` in the repo at `root`. */
const filesOn = (root, branch, dir) =>
  git(root, 'ls-tree', '-r', '--name-only', branch, '--', dir).split('\n').filter(Boolean).toSorted();

void test('POST /plan/publish of a plan with no screen commits a lean contract and names it in every body', async (t) => {
  const { post, session, tracker, root } = await webui(t);
  const got = await post('/plan/publish', publishBody(session()));
  ok(got);
  const parent = got.body.parent;
  const dir = `docs/mockups/p${parent}`;
  assert.deepEqual(filesOn(root, `parent/${parent}`, dir), [
    `${dir}/contract.md`,
    `${dir}/impact.json`,
    `${dir}/story.md`,
  ]);
  const contract = git(root, 'show', `parent/${parent}:${dir}/contract.md`);
  assert.match(contract, /Weight: lean, no screen\./u);
  assert.match(contract, /Signed: Story yes, Code yes\./u);
  assert.match(contract, /src\/layout\.mjs/u);
  const line = `Contract: ${dir}/contract.md`;
  for (const issue of tracker.issues.values()) {
    assert.ok(issue.body.includes(line), `#${issue.number} ${issue.title} names its contract`);
  }
});

void test('POST /plan/publish refuses a session with no contract, unsigned lenses or open decisions', async (t) => {
  const { post, session, tracker } = await webui(t);
  const none = await post('/plan/publish', publishBody(session({ impact: undefined, signoff: {} })));
  refused(none);
  assert.match(none.text, /no contract: run the Review step first/u);
  const unsigned = await post('/plan/publish', publishBody(session({ signoff: { story: true } })));
  refused(unsigned);
  assert.match(unsigned.text, /lens is not signed off: code/u);
  const decisions = [{ id: 'store', question: 'Where is it stored?', options: ['file', 'db'] }];
  const open = await post('/plan/publish', publishBody(session({ impact: { ...leanImpact(), decisions } })));
  refused(open);
  assert.match(open.text, /Choose first/u);
  // withoutMockups drops the UI lens only: Story and Code still hold.
  refused(await post('/plan/publish', { ...publishBody(session({ signoff: {} })), withoutMockups: true }));
  assert.equal(tracker.issues.size, 0);
});
