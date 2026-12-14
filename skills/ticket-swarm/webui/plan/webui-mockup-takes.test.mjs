// The takes of a mockup (SPEC 5.12): several directions of one screen, each a track of versions. A session with no
// takes reads as one take A; new takes draw one turn each, one after the other; a take continues, branches, folds and
// unfolds; a restore stays in its take; a turn can be stopped and costs what it used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fakeClaude, init, places, planServer, result, tempDir } from '../../fixtures/plan-session.mjs';
import {
  drawTakes,
  estimateTakes,
  foldTakes,
  labelOf,
  mockupsOf,
  mockupTurn,
  restoreMockup,
  shippingOf,
  stopMockup,
  takesOf,
} from './webui-mockups.mjs';
import { loadSession } from './webui-plan.mjs';

const SCREEN = { id: 'board', title: 'Board', view: 'board', width: 1440, fixture: 'f', exists: true };
const doc = (marker) => `<!doctype html><html><body><p>${marker}</p></body></html>`;
const drawn = (marker, cost) =>
  [init, result({ result: `Here it is.\n\`\`\`html\n${doc(marker)}\n\`\`\``, total_cost_usd: cost })].join('');
const render = async (htmlPath, pngPath) => writeFileSync(pngPath, `PNG of ${path.basename(htmlPath)}`);
const sent = (call) => call.stdin;
const near = (a, b) => Math.abs(a - b) < 1e-9;

function seed(home, extra = {}) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const decisions = [{ id: 'screens', question: 'Screens', status: 'settled', answer: JSON.stringify([SCREEN]) }];
  writeFileSync(
    path.join(dir, 's1.json'),
    JSON.stringify({ id: 's1', root: home, state: 'done', idea: 'x', decisions, outline: [], costUsd: 0, ...extra }),
  );
}

const mockup = (home) => mockupsOf({ home, session: loadSession({ home, id: 's1' }) })[0];
const rows = (home) => mockup(home).versions.map((v) => [v.version, v.take, v.label, v.parent]);
const takeRows = (home) => mockup(home).takes.map((t) => [t.id, t.title, t.from, t.folded, t.versions]);

/** Two versions of take A drawn the way the first build drew them: no take kept with them. */
async function twoVersions(home) {
  const { spawn } = fakeClaude([drawn('a1', 0.1), drawn('a2', 0.3)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Bigger bell' });
  return ctx;
}

test('a session with no takes reads as one take A, labelled A1, A2…, and its newest version ships', () => {
  const session = { id: 's1', mockupVersions: { board: { 2: { parent: 1, restored: false } } } };
  const takes = takesOf(session, 'board', [1, 2, 3]);
  assert.deepEqual(
    takes.map((t) => [t.id, t.folded, t.versions]),
    [['A', false, [1, 2, 3]]],
  );
  assert.deepEqual(
    [1, 2, 3].map((v) => labelOf(takes, v)),
    ['A1', 'A2', 'A3'],
  );
  assert.deepEqual(shippingOf(session, 'board', [1, 2, 3]), [3]);
  assert.deepEqual(shippingOf({ ...session, approved: { board: 2 } }, 'board', [1, 2, 3]), [2], 'approved ships');
  assert.deepEqual(takesOf({}, 'board', []), [], 'no version, no take');
});

test('new takes draw one turn each, one after the other, from the version named, each with its own line', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  await twoVersions(home);
  const { calls, spawn } = fakeClaude([drawn('b1', 0.11), drawn('c1', 0.13)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  let steps = 0;
  const out = await drawTakes(ctx, {
    id: 's1',
    screen: SCREEN,
    takes: [{ hint: 'Cards above the chat' }, { hint: '' }],
    from: 2,
    progress: () => {
      steps += 1;
    },
  });
  assert.deepEqual(
    out.takes.map((x) => [x.take, x.version]),
    [
      ['B', 3],
      ['C', 4],
    ],
  );
  assert.equal(steps, 3, 'once the takes are kept, then after each take');
  assert.equal(calls.length, 2, 'one turn per take');
  for (const call of calls) {
    assert.match(sent(call), /THE MOCKUP TO CHANGE \(v2\)/u, 'each take starts from v2');
    assert.match(sent(call), /<p>a2<\/p>/u);
    assert.match(sent(call), /THIS TAKE/u);
  }
  assert.match(sent(calls[0]), /Cards above the chat/u);
  assert.match(sent(calls[1]), /differs from the other takes/u, 'a take with no line is told to differ');
  assert.deepEqual(rows(home), [
    [1, 'A', 'A1', null],
    [2, 'A', 'A2', 1],
    [3, 'B', 'B1', 2],
    [4, 'C', 'C1', 2],
  ]);
  assert.deepEqual(takeRows(home), [
    ['A', '', null, false, [1, 2]],
    ['B', 'Cards above the chat', 2, false, [3]],
    ['C', '', 2, false, [4]],
  ]);
  assert.deepEqual(mockup(home).shipping, [2, 3, 4], 'with none approved, the newest of each open take ships');
  const session = loadSession({ home, id: 's1' });
  assert.deepEqual(
    session.revisions.slice(-2).map((r) => [r.by, r.what, r.costUsd, r.parts]),
    [
      ['designer', 'board B1 (v3)', 0.11, ['ui']],
      ['designer', 'board C1 (v4)', 0.13, ['ui']],
    ],
  );
  assert.ok(near(session.costUsd, 0.1 + 0.3 + 0.11 + 0.13));
});

test('takes from the spec alone get no parent HTML, and the first takes of an undrawn screen start at A', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  const { calls, spawn } = fakeClaude([drawn('a1', 0.1), drawn('b1', 0.1)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{ hint: 'Calm' }, { hint: 'Loud' }] });
  assert.doesNotMatch(sent(calls[0]), /THE MOCKUP TO CHANGE/u);
  assert.deepEqual(rows(home), [
    [1, 'A', 'A1', null],
    [2, 'B', 'B1', null],
  ]);
  await assert.rejects(drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [] }), { status: 400 });
  await assert.rejects(drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{}, {}, {}, {}] }), { status: 400 });
  await assert.rejects(drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{}], from: 9 }), { status: 400 });
  assert.equal(calls.length, 2, 'a refused ask starts no turn');
});

test('a take continues from its own newest version, and a branch starts a new take from any version', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  await twoVersions(home);
  const first = fakeClaude([drawn('b1', 0.1), drawn('c1', 0.1)]);
  await drawTakes(
    { home, root: home, spawn: first.spawn, render, provider: 'claude' },
    { id: 's1', screen: SCREEN, takes: [{ hint: 'B' }, { hint: 'C' }], from: 2 },
  );
  const { calls, spawn } = fakeClaude([drawn('b2', 0.2), drawn('d1', 0.2)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, take: 'B', ask: 'Tighter' });
  assert.match(sent(calls[0]), /THE MOCKUP TO CHANGE \(v3\)/u, 'B continues from B1, not the newest version (C1)');
  await drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{}], from: 3, ask: 'Shelf on the left', apart: false });
  assert.match(sent(calls[1]), /THE MOCKUP TO CHANGE \(v3\)/u);
  assert.doesNotMatch(sent(calls[1]), /THIS TAKE/u, 'a branch is not told to differ');
  assert.deepEqual(rows(home).slice(-2), [
    [5, 'B', 'B2', 3],
    [6, 'D', 'D1', 3],
  ]);
  assert.deepEqual(takeRows(home).at(-1), ['D', 'Shelf on the left', 3, false, [6]]);
  await assert.rejects(mockupTurn(ctx, { id: 's1', screen: SCREEN, take: 'Q' }), { status: 400 });
});

test('fold, unfold and "continue with" set the flag with no turn and no cost, as revisions; nothing is deleted', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  await twoVersions(home);
  const { spawn } = fakeClaude([drawn('b1', 0.1), drawn('c1', 0.1)]);
  await drawTakes(
    { home, root: home, spawn, render, provider: 'claude' },
    { id: 's1', screen: SCREEN, takes: [{}, {}], from: 2 },
  );
  const cost = loadSession({ home, id: 's1' }).costUsd;
  foldTakes({ home, id: 's1', screen: 'board', keep: 'B' });
  assert.deepEqual(
    takeRows(home).map((x) => [x[0], x[3]]),
    [
      ['A', true],
      ['B', false],
      ['C', true],
    ],
  );
  assert.deepEqual(mockup(home).shipping, [3], 'only the open take ships');
  assert.equal(
    loadSession({ home, id: 's1' }).revisions.at(-1).what,
    'Went on with take B of Board, Folded take A and C',
  );
  foldTakes({ home, id: 's1', screen: 'board', take: 'A', folded: false });
  const session = loadSession({ home, id: 's1' });
  assert.deepEqual(
    [session.revisions.at(-1).what, session.revisions.at(-1).costUsd, session.revisions.at(-1).parts],
    ['Unfolded take A of Board', 0, ['ui']],
  );
  assert.equal(session.costUsd, cost, 'fold and unfold are free');
  assert.equal(mockup(home).versions.length, 4, 'no version is deleted');
  assert.throws(() => foldTakes({ home, id: 's1', screen: 'board', take: 'Z' }), { status: 400 });
});

test('a restore copies a version forward as the next one of its own take, free', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  await twoVersions(home);
  const { spawn } = fakeClaude([drawn('b1', 0.1), drawn('c1', 0.1)]);
  await drawTakes(
    { home, root: home, spawn, render, provider: 'claude' },
    { id: 's1', screen: SCREEN, takes: [{}, {}], from: 2 },
  );
  const out = restoreMockup({ home, id: 's1', screen: 'board', v: 3 });
  assert.deepEqual([out.version, out.parent, out.take], [5, 3, 'B']);
  assert.deepEqual(rows(home).at(-1), [5, 'B', 'B2', 3]);
  const last = loadSession({ home, id: 's1' }).revisions.at(-1);
  assert.deepEqual([last.what, last.costUsd], ['Restored Board B1 as B2', 0]);
});

/** A spawn whose first turn writes `partial` and then waits until it is killed; the others play `streams`. */
function stalling(partial, streams) {
  const rest = fakeClaude(streams);
  let first = true;
  const spawn = (command, argv, options) => {
    if (!first) {
      return rest.spawn(command, argv, options);
    }
    first = false;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.resume();
    child.kill = () => {
      child.stdout.end();
      setImmediate(() => child.emit('close', null, 'SIGTERM'));
      return true;
    };
    child.stdout.write(partial);
    return child;
  };
  return { spawn, calls: rest.calls };
}

test('stopping a take while it is drawn charges what the turn used so far; the take is dropped, the next one draws', async (t) => {
  const home = tempDir(t, 'mockup-takes-');
  seed(home);
  await twoVersions(home);
  const partial = [init, result({ result: '', total_cost_usd: 0.04, is_error: false })].join('');
  const { spawn } = stalling(partial, [drawn('c1', 0.12)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  const running = drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{ hint: 'B' }, { hint: 'C' }], from: 2 });
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  assert.equal(mockup(home).drawingTake, 'B');
  assert.equal(mockup(home).running, true);
  await assert.rejects(mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'x' }), { status: 409 }, 'one draw at a time');
  assert.deepEqual(stopMockup({ id: 's1', screen: 'board' }), { stopped: true, take: 'B' });
  const out = await running;
  assert.deepEqual(
    out.takes.map((x) => [x.take, x.stopped ?? false, x.version ?? null]),
    [
      ['B', true, null],
      ['C', false, 3],
    ],
  );
  assert.deepEqual(
    takeRows(home).map((x) => x[0]),
    ['A', 'C'],
    'B drew nothing and is dropped',
  );
  const session = loadSession({ home, id: 's1' });
  const stopped = session.revisions.find((r) => r.what === 'Stopped take B of Board');
  assert.ok(stopped && near(stopped.costUsd, 0.04), 'the stop is a revision with what the turn used');
  assert.ok(near(session.costUsd, 0.1 + 0.3 + 0.04 + 0.12));
  assert.equal(readdirSync(path.join(home, '.claude', 'swarm-plan', 's1', 'mockups', 'board')).length, 6);
  assert.deepEqual(stopMockup({ id: 's1', screen: 'board' }), { stopped: false }, 'nothing runs');
});

test('the estimate is N times the mean cost of the turns of this screen, else of any screen, else none', () => {
  const chat = [
    { screen: 'board', costUsd: 0.1 },
    { screen: 'board', costUsd: 0.3 },
    { screen: 'map', costUsd: 1 },
  ];
  const board = estimateTakes({ mockupChat: chat }, 'board', 2);
  assert.deepEqual([board.turns, near(board.meanUsd, 0.2), near(board.usd, 0.4)], [2, true, true]);
  const other = estimateTakes({ mockupChat: chat }, 'home', 3);
  assert.ok(near(other.usd, 3 * (1.4 / 3)), 'a screen with no turn reads the mean of the session');
  assert.deepEqual(estimateTakes({}, 'board', 2), { turns: 2, meanUsd: null, usd: null });
});

test('POST /plan/mockup draws takes and branches; fold, stop and estimate are routes with no turn', async (t) => {
  const { root, home } = places(t, 'mockup-takes');
  seed(home);
  await twoVersions(home);
  const server = await planServer(t, { root, home }, [drawn('b1', 0.1), drawn('c1', 0.2), drawn('d1', 0.3)]);
  const estimate = await server.post('/plan/mockup/estimate', { id: 's1', screen: 'board', n: 2 });
  assert.equal(estimate.status, 200);
  assert.ok(near(estimate.body.usd, 0.4));
  const takes = await server.post('/plan/mockup', {
    id: 's1',
    screen: 'board',
    takes: [{ hint: 'Cards' }, { hint: 'List' }],
    from: 2,
  });
  assert.equal(takes.status, 200, JSON.stringify(takes.body));
  assert.deepEqual(
    takes.body.takes.map((x) => [x.take, x.version]),
    [
      ['B', 3],
      ['C', 4],
    ],
  );
  const shown = takes.body.session.mockups[0];
  assert.deepEqual(
    shown.takes.map((x) => x.id),
    ['A', 'B', 'C'],
  );
  assert.deepEqual(
    shown.versions.map((v) => v.label),
    ['A1', 'A2', 'B1', 'C1'],
  );
  const branch = await server.post('/plan/mockup', { id: 's1', screen: 'board', from: 1, ask: 'Back to plain' });
  assert.equal(branch.status, 200, JSON.stringify(branch.body));
  assert.deepEqual(
    branch.body.takes.map((x) => [x.take, x.version]),
    [['D', 5]],
  );
  assert.match(server.calls[2].stdin, /THE MOCKUP TO CHANGE \(v1\)/u);
  const fold = await server.post('/plan/mockup/fold', { id: 's1', screen: 'board', keep: 'D' });
  assert.equal(fold.status, 200, JSON.stringify(fold.body));
  assert.deepEqual(
    fold.body.session.mockups[0].takes.map((x) => [x.id, x.folded]),
    [
      ['A', true],
      ['B', true],
      ['C', true],
      ['D', false],
    ],
  );
  const stop = await server.post('/plan/mockup/stop', { id: 's1', screen: 'board' });
  assert.deepEqual([stop.status, stop.body.stopped], [200, false]);
  assert.equal(server.calls.length, 3, 'fold, stop and estimate run no turn');
});
