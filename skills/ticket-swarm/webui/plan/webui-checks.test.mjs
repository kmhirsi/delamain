import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  approve,
  checkingOf,
  checksErrors,
  keepEdits,
  KINDS,
  RELATIONS,
  saveChecks,
  startApproval,
  takeBackApproval,
} from './webui-checks.mjs';
import { saveMockup } from './webui-mockups.mjs';
import { signOff } from './webui-impact.mjs';
import { loadSession, patchSession } from './webui-plan.mjs';
import { stationsOf } from './plan-stations.mjs';
import { revisionsFor, staleOf } from './webui-revisions.mjs';
import { startServer } from '../server/webui-server.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'checks-'));
const HTML = '<!doctype html><style>body{}</style><p>x</p>';
const render = async (htmlPath, pngPath) => writeFileSync(pngPath, 'PNG');

const EXAMPLE = [
  {
    id: 'bell',
    kind: 'present',
    text: 'A bell button',
    a: { role: 'button', name: 'Inbox*', within: { role: 'banner' } },
  },
  {
    id: 'answers-one-row',
    kind: 'layout',
    relation: 'same-row',
    text: 'One row',
    a: { role: 'button', within: { role: 'listitem' } },
  },
  { id: 'look', kind: 'look', text: 'Same order, spacing and tones as the mockup' },
];

const has = (errors, re) => errors.some((e) => re.test(e));

test('KINDS and RELATIONS list the SPEC values', () => {
  assert.deepEqual([...KINDS].toSorted(), ['absent', 'layout', 'look', 'present']);
  assert.deepEqual([...RELATIONS].toSorted(), ['above', 'inside', 'min-size', 'no-overflow', 'no-overlap', 'same-row']);
});

test('checksErrors accepts the example of SPEC 5.12', () => {
  assert.deepEqual(checksErrors(EXAMPLE), []);
  const more = [
    { id: 'u', kind: 'layout', relation: 'above', text: 't', a: { role: 'banner' }, b: { role: 'main' } },
    { id: 'm', kind: 'layout', relation: 'min-size', text: 't', a: { role: 'button' }, min: { width: 40, height: 24 } },
    { id: 'x', kind: 'absent', text: 't', a: { role: 'dialog' } },
  ];
  assert.deepEqual(checksErrors(more), []);
});

const one = (check) => checksErrors([{ id: 'c', text: 't', ...check }]);

test('checksErrors names each bad shape', () => {
  assert.ok(has(one({ kind: 'nope', a: { role: 'button' } }), /kind/iu));
  assert.ok(has(one({ kind: 'layout', relation: 'beside', a: { role: 'button' } }), /relation/iu));
  assert.ok(has(one({ kind: 'layout', relation: 'above', a: { role: 'button' } }), /\bb\b/u));
  assert.ok(has(one({ kind: 'layout', relation: 'inside', a: { role: 'button' } }), /\bb\b/u));
  assert.ok(has(one({ kind: 'layout', relation: 'no-overlap', a: { role: 'button' } }), /\bb\b/u));
  assert.ok(has(one({ kind: 'layout', relation: 'min-size', a: { role: 'button' } }), /min/u));
  assert.ok(has(one({ kind: 'present', a: { name: 'x' } }), /role/u));
  assert.ok(has(one({ kind: 'present', a: { role: 'button', within: 'banner' } }), /within/u));
  assert.ok(has(one({ kind: 'present', a: { role: 'button', within: { name: 'x' } } }), /role/u));
  assert.ok(has(checksErrors([EXAMPLE[0], EXAMPLE[0]]), /duplicate/iu));
});

test('keepEdits keeps an edited row whose selector still applies and reports the dropped ones', () => {
  const oldChecks = [
    { id: 'bell', kind: 'present', text: 'Owner wording', a: { role: 'button', name: 'Inbox*' } },
    { id: 'gone', kind: 'present', text: 'Owner row', a: { role: 'dialog' } },
    { id: 'plain', kind: 'present', text: 'Old plain', a: { role: 'list' } },
  ];
  const newChecks = [
    { id: 'bell', kind: 'present', text: 'Designer wording', a: { role: 'button', name: 'Inbox*' } },
    { id: 'plain', kind: 'present', text: 'New plain', a: { role: 'list' } },
    { id: 'extra', kind: 'present', text: 'Extra', a: { role: 'main' } },
  ];
  const { checks, dropped } = keepEdits(oldChecks, newChecks, ['bell', 'gone']);
  assert.equal(checks.find((c) => c.id === 'bell').text, 'Owner wording');
  assert.equal(checks.find((c) => c.id === 'plain').text, 'New plain');
  assert.ok(checks.some((c) => c.id === 'extra'));
  assert.ok(!checks.some((c) => c.id === 'gone'));
  assert.equal(dropped.length, 1);
  assert.ok(JSON.stringify(dropped).includes('gone'));
});

const line = (v) => `${JSON.stringify(v)}\n`;
const stream = (text) =>
  [
    line({ type: 'system', subtype: 'init', session_id: 'd1' }),
    line({
      type: 'assistant',
      session_id: 'd1',
      message: { role: 'assistant', content: [{ type: 'text', text }] },
    }),
    line({ type: 'result', subtype: 'success', is_error: false, session_id: 'd1', result: text, total_cost_usd: 0.01 }),
  ].join('');
const answerOf = (checks) => `Checks.\n\`\`\`json\n${JSON.stringify(checks)}\n\`\`\``;

function fakeClaude(streams) {
  const queue = [...streams];
  return (command, argv) => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const out = Array.isArray(argv) ? (queue.shift() ?? '') : '';
    setImmediate(() => {
      child.stdout.end(out);
      child.stderr.end();
      setImmediate(() => {
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
}

function seed(home, id = 's1') {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${id}.json`),
    JSON.stringify({
      id,
      root: home,
      state: 'asking',
      idea: 'x',
      decisions: [
        {
          id: 'screens',
          question: 'Screens',
          status: 'settled',
          answer: JSON.stringify([
            { id: 'board', title: 'Board', view: 'board', width: 1440, fixture: 'f', exists: true },
          ]),
        },
      ],
      outline: [],
    }),
  );
}

test('approve saves the checks of the version and sets the state approved', async () => {
  const home = tmp();
  seed(home);
  await saveMockup({ home, id: 's1', screen: 'board', html: HTML, render });
  const spawn = fakeClaude([stream(answerOf(EXAMPLE))]);
  const out = await approve({ home, root: home, id: 's1', screen: 'board', version: 1, spawn });
  assert.deepEqual(
    out.checks.map((c) => c.id),
    ['bell', 'answers-one-row', 'look'],
  );
  const saved = loadSession({ home, id: 's1' });
  assert.equal(saved.approved.board, 1);
  assert.equal(saved.revisions[0].what, 'Approved Board v1');
  const { snap: _snap, at: _at, ...rev } = saved.revisions.at(-1);
  assert.deepEqual(rev, { n: 2, by: 'designer', what: 'Wrote the checks of Board v1', parts: ['ui'], costUsd: 0.01 });
});

test('a turn whose checks do not validate can answer once more', async () => {
  const home = tmp();
  seed(home);
  await saveMockup({ home, id: 's1', screen: 'board', html: HTML, render });
  const bad = [{ id: 'c', kind: 'nope', text: 't' }];
  const spawn = fakeClaude([stream(answerOf(bad)), stream(answerOf(EXAMPLE))]);
  const out = await approve({ home, root: home, id: 's1', screen: 'board', version: 1, spawn });
  assert.equal(out.checks.length, 3);
});

test('saveChecks saves a valid list and returns the reasons for an invalid one', () => {
  const home = tmp();
  seed(home);
  const ok = saveChecks({ home, id: 's1', screen: 'board', checks: EXAMPLE });
  assert.equal(ok.checks.length, 3);
  const bad = saveChecks({ home, id: 's1', screen: 'board', checks: [{ id: 'c', kind: 'nope', text: 't' }] });
  assert.ok(Array.isArray(bad.errors) && bad.errors.length > 0);
  assert.equal(bad.checks, undefined);
});

test('POST /plan/checks saves an edited list and refuses a bad one with the reasons', async (t) => {
  const home = tmp();
  seed(home);
  const server = await startServer({ root: home, port: 0, home, spawn: fakeClaude([]) });
  t.after(() => server.close());
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const post = (route, body) =>
    fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const ok = await post('/plan/checks', { id: 's1', screen: 'board', checks: EXAMPLE });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).checks.length, 3);
  const bad = await post('/plan/checks', { id: 's1', screen: 'board', checks: [{ id: 'c', kind: 'nope', text: 't' }] });
  assert.ok(bad.status >= 400 || (await bad.clone().json()).errors);
  assert.ok(JSON.stringify(await bad.json()).includes('kind'));
});

test('a later approval keeps the owner edits that still apply', async () => {
  const home = tmp();
  seed(home);
  await saveMockup({ home, id: 's1', screen: 'board', html: HTML, render });
  const first = await approve({
    home,
    root: home,
    id: 's1',
    screen: 'board',
    version: 1,
    spawn: fakeClaude([stream(answerOf(EXAMPLE))]),
  });
  const edited = first.checks.map((c) => Object.assign({}, c, c.id === 'bell' ? { text: 'Owner text' } : {}));
  saveChecks({ home, id: 's1', screen: 'board', checks: edited });
  await saveMockup({ home, id: 's1', screen: 'board', html: `${HTML}<p>2</p>`, render });
  const rewrite = EXAMPLE.map((c) => Object.assign({}, c, c.id === 'bell' ? { text: 'Designer text' } : {}));
  const second = await approve({
    home,
    root: home,
    id: 's1',
    screen: 'board',
    version: 2,
    spawn: fakeClaude([stream(answerOf(rewrite))]),
  });
  assert.equal(second.checks.find((c) => c.id === 'bell').text, 'Owner text');
});

test('the approval is saved before its checks are written, and a refused list can be written again', async () => {
  const home = tmp();
  seed(home);
  await saveMockup({ home, id: 's1', screen: 'board', html: HTML, render });
  const now = () => loadSession({ home, id: 's1' });
  const input = { home, root: home, id: 's1', screen: 'board', version: 1 };
  const bad = stream(answerOf([{ id: 'c', kind: 'nope', text: 't' }]));
  const { written } = startApproval({ ...input, spawn: fakeClaude([bad, bad]) });
  assert.equal(now().approved.board, 1);
  assert.equal(checkingOf(now(), 'board').checking, true);
  assert.throws(() => startApproval({ ...input, spawn: fakeClaude([]) }), /are being written/u);
  await assert.rejects(written, /refused/u);
  const left = checkingOf(now(), 'board');
  assert.deepEqual([left.checking, left.checksMissing], [false, true]);
  assert.match(left.checksError, /refused/u);
  await approve({ ...input, spawn: fakeClaude([stream(answerOf(EXAMPLE))]) });
  assert.deepEqual(checkingOf(now(), 'board'), { checking: false, checksMissing: false, checksError: null });
  assert.equal(now().revisions.filter((r) => r.what === 'Approved Board v1').length, 1);
});

test('a session approved by an earlier version of the app has no check to wait for', () => {
  const old = { id: 'old', approved: { board: 1 }, checks: { board: EXAMPLE } };
  assert.deepEqual(checkingOf(old, 'board'), { checking: false, checksMissing: false, checksError: null });
});

async function drawnTwice() {
  const home = tmp();
  seed(home);
  await saveMockup({ home, id: 's1', screen: 'board', html: HTML, render });
  await saveMockup({ home, id: 's1', screen: 'board', html: `${HTML}<p>2</p>`, render });
  const own = { home, root: home, id: 's1', screen: 'board' };
  const now = () => loadSession({ home, id: 's1' });
  const accept = (version, checks = EXAMPLE) =>
    approve({ ...own, version, spawn: fakeClaude([stream(answerOf(checks))]) });
  return { own, now, accept, undo: (version) => takeBackApproval({ ...own, version }) };
}

test('an approval taken back leaves the drawing to approve, keeps its checks and costs nothing', async () => {
  const { now, accept, undo } = await drawnTwice();
  await accept(1);
  const { costUsd, checks } = now();
  undo(1);
  const after = now();
  assert.deepEqual([after.approved, after.checked, after.costUsd], [{}, {}, costUsd]);
  assert.deepEqual(after.checks, checks);
  const { by, what, parts } = after.revisions.at(-1);
  assert.deepEqual([by, what, parts], ['you', 'Took back the approval of Board v1', ['ui']]);
  assert.throws(() => undo(1), /not the approved one/u);
});

test('an approval in place of another one gives the first back with its own checks, and once more takes that back', async () => {
  const { own, now, accept, undo } = await drawnTwice();
  await accept(1);
  const edited = EXAMPLE.map((c) => Object.assign({}, c, c.id === 'look' ? { text: 'Mine' } : {}));
  saveChecks({ ...own, checks: edited });
  await accept(2, EXAMPLE.slice(0, 1));
  undo(2);
  assert.deepEqual([now().approved.board, now().checked.board], [1, 1]);
  assert.deepEqual(now().checks.board, edited);
  assert.match(now().revisions.at(-1).what, /v1 is the approved one again$/u);
  undo(1);
  assert.deepEqual(now().approved, {});
  await accept(2);
  undo(2);
  assert.deepEqual(now().approved, {});
});

const IMPACT = {
  story: { text: 'x', category: 'feature', stories: [] },
  places: [],
  ways: [],
  files: [],
  interfaces: [],
  deps: [],
  assets: [],
  screens: [{ id: 'board', title: 'Board' }],
  components: [],
  decisions: [],
};

test('an approval taken back opens UI again and holds the stations after it, also when they were approved', async () => {
  const { own, now, accept, undo } = await drawnTwice();
  await accept(1);
  const draft = { title: 'T', body: 'B', tickets: [{ id: 'T1', title: 'One', body: 'b', model: 'sonnet' }] };
  patchSession({ ...own, patch: () => ({ impact: IMPACT, draft }), revision: { by: 'planner', what: 'x' } });
  for (const lens of ['story', 'ui', 'code']) {
    signOff({ ...own, lens });
  }
  const screens = [{ id: 'board', title: 'Board' }];
  const states = () =>
    Object.fromEntries(
      stationsOf({ ...now(), ...revisionsFor(now()), screens })
        .filter(({ id }) => ['story', 'ui', 'code', 'tickets'].includes(id))
        .map(({ id, state }) => [id, state]),
    );
  assert.deepEqual(states(), { story: 'done', ui: 'done', code: 'done', tickets: 'now' });
  undo(1);
  assert.deepEqual(states(), { story: 'done', ui: 'now', code: 'held', tickets: 'held' });
  assert.throws(() => signOff({ ...own, lens: 'ui' }), /Approve the mockups first: Board/u);
  assert.equal(staleOf(now()), null);
  await accept(1);
  assert.deepEqual(states(), { story: 'done', ui: 'done', code: 'done', tickets: 'now' });
  undo(1);
  await accept(2);
  assert.deepEqual(states(), { story: 'done', ui: 'now', code: 'held', tickets: 'held' });
});

test('an approval with no fingerprint in its sign-off opens UI again too, and none is taken back once published', async () => {
  const { own, now, accept, undo } = await drawnTwice();
  await accept(1);
  patchSession({ ...own, patch: () => ({ impact: IMPACT, signoff: { story: true, ui: true } }) });
  undo(1);
  assert.deepEqual(now().signoff, { story: true });
  await accept(1);
  patchSession({ ...own, patch: () => ({ published: { parent: 7 } }) });
  assert.throws(() => undo(1), /on the board/u);
});

test('a version approved again while its checks are written pays for them once', async () => {
  const { own, now, undo } = await drawnTwice();
  const first = startApproval({ ...own, version: 1, spawn: fakeClaude([stream(answerOf(EXAMPLE))]) });
  undo(1);
  assert.equal(checkingOf(now(), 'board').checking, false);
  const again = startApproval({ ...own, version: 1, spawn: fakeClaude([]) });
  await Promise.all([first.written, again.written]);
  assert.deepEqual([now().approved.board, now().checked.board, now().checks.board.length], [1, 1, 3]);
});

test('POST /plan/approve with on false takes the approval back', async (t) => {
  const { own, now, accept } = await drawnTwice();
  await accept(1);
  const server = await startServer({ home: own.home, root: own.root, port: 0, spawn: fakeClaude([]) });
  t.after(() => server.close());
  const { origin } = new URL(server.url);
  const post = (body) =>
    fetch(`${origin}/plan/approve`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 's1', screen: 'board', on: false, ...body }),
    });
  assert.equal((await post({ version: 2 })).status, 409);
  const reply = await post({ version: 1 });
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).session.mockups[0].approved, null);
  assert.deepEqual(now().approved, {});
});
