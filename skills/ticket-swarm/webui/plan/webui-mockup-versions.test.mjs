// The versions of a mockup (SPEC 5.12): each one names the version it was drawn from, a designer turn on a screen
// edits that parent's HTML, and a restore copies an older version forward with no turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fakeClaude, init, places, planServer, result, tempDir } from '../../fixtures/plan-session.mjs';
import { mockupsOf, mockupTurn, restoreMockup } from './webui-mockups.mjs';
import { loadSession } from './webui-plan.mjs';

const SCREEN = { id: 'board', title: 'Board', view: 'board', width: 1440, fixture: 'f', exists: true };
const doc = (marker) => `<!doctype html><html><body><p>${marker}</p></body></html>`;
const drawn = (marker, cost) =>
  [init, result({ result: `Here it is.\n\`\`\`html\n${doc(marker)}\n\`\`\``, total_cost_usd: cost })].join('');
const render = async (htmlPath, pngPath) => writeFileSync(pngPath, `PNG of ${path.basename(htmlPath)}`);
const sent = (call) => `${JSON.stringify(call.argv)}\n${call.stdin}`;

function seed(home, extra = {}) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const decisions = [{ id: 'screens', question: 'Screens', status: 'settled', answer: JSON.stringify([SCREEN]) }];
  writeFileSync(
    path.join(dir, 's1.json'),
    JSON.stringify({ id: 's1', root: home, state: 'done', idea: 'x', decisions, outline: [], costUsd: 0, ...extra }),
  );
}

const versions = (home) =>
  mockupsOf({ home, session: loadSession({ home, id: 's1' }) })[0].versions.map((v) => [
    v.version,
    v.parent,
    v.costUsd,
    v.restored,
  ]);

test('a designer turn on a drawn screen edits its newest version, or the one the owner names', async (t) => {
  const home = tempDir(t, 'mockup-versions-');
  seed(home);
  const { calls, spawn } = fakeClaude([drawn('first', 0.1), drawn('second', 0.2), drawn('third', 0.3)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Bigger bell' });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Back to plain', from: 1 });
  assert.doesNotMatch(sent(calls[0]), /THE MOCKUP TO CHANGE/u, 'the first version has no parent');
  assert.match(sent(calls[1]), /THE MOCKUP TO CHANGE \(v1\)/u);
  assert.match(sent(calls[1]), /<p>first<\/p>/u, 'v2 edits the HTML of v1');
  assert.match(sent(calls[2]), /THE MOCKUP TO CHANGE \(v1\)/u, 'the owner named v1');
  assert.doesNotMatch(sent(calls[2]), /<p>second<\/p>/u);
  assert.deepEqual(versions(home), [
    [1, null, 0.1, false],
    [2, 1, 0.2, false],
    [3, 1, 0.3, false],
  ]);
  assert.deepEqual(
    loadSession({ home, id: 's1' }).mockupChat.map((e) => [e.version, e.parent]),
    [
      [1, null],
      [2, 1],
      [3, 1],
    ],
  );
  await assert.rejects(mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'x', from: 9 }), { status: 400 });
  assert.equal(calls.length, 3, 'an unknown parent starts no turn');
});

test('a restore copies a version forward as the next one, with no turn and no cost, as a revision', async (t) => {
  const home = tempDir(t, 'mockup-versions-');
  seed(home);
  const { calls, spawn } = fakeClaude([drawn('first', 0.1), drawn('second', 0.2)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Bigger bell' });
  const out = restoreMockup({ home, id: 's1', screen: 'board', v: 1 });
  assert.deepEqual([out.version, out.parent], [3, 1]);
  const dir = path.join(home, '.claude', 'swarm-plan', 's1', 'mockups', 'board');
  assert.equal(readFileSync(path.join(dir, 'v3.html'), 'utf8'), doc('first'));
  assert.equal(readFileSync(path.join(dir, 'v3.png'), 'utf8'), 'PNG of v1.html', 'the PNG is copied, not drawn');
  assert.equal(calls.length, 2, 'no turn');
  assert.deepEqual(versions(home), [
    [1, null, 0.1, false],
    [2, 1, 0.2, false],
    [3, 1, 0, true],
  ]);
  const session = loadSession({ home, id: 's1' });
  const last = session.revisions.at(-1);
  assert.deepEqual(
    [last.n, last.by, last.what, last.parts, last.costUsd, last.snap.versions],
    [3, 'you', 'Restored board v1 as v3', ['ui'], 0, { board: 3 }],
  );
  assert.ok(Math.abs(session.costUsd - 0.3) < 1e-9, 'a restore costs nothing');
  await mockupTurn({ ...ctx, spawn: fakeClaude([drawn('fourth', 0.1)]).spawn }, { id: 's1', screen: SCREEN });
  assert.equal(versions(home).at(-1)[1], 3, 'the next turn continues the restored version');
});

test('a restore refuses an unknown version and a published session', async (t) => {
  const home = tempDir(t, 'mockup-versions-');
  seed(home);
  assert.throws(() => restoreMockup({ home, id: 's1', screen: 'board', v: 1 }), { status: 400 });
  assert.throws(() => restoreMockup({ home, id: 'nope', screen: 'board', v: 1 }), { status: 404 });
  seed(home, { published: { parent: 7 } });
  assert.throws(() => restoreMockup({ home, id: 's1', screen: 'board', v: 1 }), { status: 409 });
});

test('versions saved before parents were kept read as a line, each from the one before', async (t) => {
  const home = tempDir(t, 'mockup-versions-');
  seed(home);
  const dir = path.join(home, '.claude', 'swarm-plan', 's1', 'mockups', 'board');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'v1.html'), doc('a'));
  writeFileSync(path.join(dir, 'v2.html'), doc('b'));
  assert.deepEqual(versions(home), [
    [1, null, 0, false],
    [2, 1, 0, false],
  ]);
});

test('POST /plan/mockup/restore replies with the new version and the session; GET /plan shows parent and cost', async (t) => {
  const { root, home } = places(t, 'mockup-restore');
  seed(home);
  const { spawn } = fakeClaude([drawn('first', 0.1), drawn('second', 0.2)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Bigger bell' });
  const server = await planServer(t, { root, home }, []);
  const restored = await server.post('/plan/mockup/restore', { id: 's1', screen: 'board', v: 1 });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual([restored.body.version, restored.body.parent], [3, 1]);
  assert.deepEqual(
    restored.body.session.mockups[0].versions.map((v) => [v.version, v.parent, v.costUsd, v.restored]),
    [
      [1, null, 0.1, false],
      [2, 1, 0.2, false],
      [3, 1, 0, true],
    ],
  );
  assert.equal(restored.body.session.revisions.at(-1).what, 'Restored board v1 as v3');
  const refused = await server.post('/plan/mockup/restore', { id: 's1', screen: 'board', v: 9 });
  assert.equal(refused.status, 400);
  assert.equal(server.calls.length, 0, 'no turn');
});
