import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeClaude, init, result, tempDir } from '../../fixtures/plan-session.mjs';
import { impactTurn } from './webui-impact.mjs';
import { drawTakes, mockupsOf, mockupTurn, restoreMockup } from './webui-mockups.mjs';
import { freshViews, heldTurns, viewsFor } from './webui-plan-hold.mjs';
import { loadSession, patchSession, PlanError } from './webui-plan.mjs';

const SCREEN = { id: 'board', title: 'Board', view: 'board', width: 1440, fixture: 'f', exists: true };
const page = '```html\n<!doctype html><html><body><p>one</p></body></html>\n```';
const drawing = [init, result({ result: page, total_cost_usd: 0.1 })].join('');
const render = async (htmlPath, pngPath) => writeFileSync(pngPath, 'PNG');

const OK = { ux: { state: 'ok' }, ui: { state: 'ok' }, map: { state: 'ok' } };
const OLD = {
  ux: { state: 'behind', since: '2026-12-24T10:00:00.000Z', commits: 265 },
  ui: { state: 'ok' },
  map: { state: 'behind', missing: 49, gone: 2 },
};

function seed(home, extra = {}) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const decisions = [{ id: 'screens', question: 'Screens', status: 'settled', answer: JSON.stringify([SCREEN]) }];
  const session = { id: 's1', root: home, state: 'done', idea: 'x', decisions, outline: [], costUsd: 0, ...extra };
  writeFileSync(path.join(dir, 's1.json'), JSON.stringify(session));
}

function fakeViews(parts) {
  const heard = new Set();
  const at = { parts, updates: [], begun: [] };
  const views = {
    look: async () => null,
    now: () => ({ state: 'any', share: 0, parts: at.parts }),
    peek: () => (at.parts ? { state: 'any', share: 0, parts: at.parts } : null),
    onChange: (fn) => heard.add(fn),
    update: async (given) => at.updates.push(given),
    begin: async (by) => at.begun.push(by),
  };
  const become = (next) => {
    at.parts = next;
    heard.forEach((fn) => fn());
  };
  return { at, views, become };
}

const settled = async () =>
  new Promise((done) => {
    setTimeout(done, 20);
  });

const session = (home) => loadSession({ home, id: 's1' });

test('no way in draws while a view is behind the code: the server refuses before the model runs', async (t) => {
  const home = tempDir(t, 'plan-hold-');
  seed(home);
  const { spawn, calls } = fakeClaude([drawing]);
  const { views } = fakeViews(OLD);
  const ctx = { home, root: home, spawn, render, provider: 'claude', views };
  const held = { status: 409, held: true };
  await assert.rejects(mockupTurn(ctx, { id: 's1', screen: SCREEN }), held);
  await assert.rejects(drawTakes(ctx, { id: 's1', screen: SCREEN, takes: [{ hint: 'Calm' }] }), held);
  await assert.rejects(impactTurn(ctx, { id: 's1' }), held);
  assert.equal(calls.length, 0);
  assert.deepEqual(session(home).takes, undefined, 'a held take leaves no empty take behind');
});

test('a view that was never made holds nothing', async (t) => {
  const home = tempDir(t, 'plan-hold-none-');
  seed(home);
  const none = { state: 'none', cause: 'not-made' };
  const { views } = fakeViews({ ux: none, ui: none, map: none });
  assert.equal(await freshViews({ home, root: home, views }, session(home)), null);
});

test('a plan that changes nothing on screen waits for the map alone', async (t) => {
  const home = tempDir(t, 'plan-hold-same-');
  seed(home, { shows: 'same' });
  const { views, at } = fakeViews({ ...OLD, map: { state: 'ok' } });
  assert.equal(await freshViews({ home, root: home, views }, session(home)), null);
  at.parts = OLD;
  await assert.rejects(freshViews({ home, root: home, views }, session(home)), { held: true });
});

test('a drawing made on the old views keeps the mark with its version, also once restored', async (t) => {
  const home = tempDir(t, 'plan-hold-old-');
  seed(home, { oldViews: { at: 'now' } });
  const { spawn } = fakeClaude([drawing, drawing]);
  const { views, at } = fakeViews(OLD);
  const ctx = { home, root: home, spawn, render, provider: 'claude', views };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  const mark = { since: '2026-12-24T10:00:00.000Z', commits: 265, files: 51 };
  assert.deepEqual(session(home).mockupVersions.board[1].oldViews, mark);
  restoreMockup({ home, id: 's1', screen: 'board', v: 1 });
  assert.deepEqual(session(home).mockupVersions.board[2].oldViews, mark);
  at.parts = OK;
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Again' });
  const [{ versions }] = mockupsOf({ home, session: session(home) });
  assert.deepEqual(
    versions.map(({ oldViews }) => oldViews !== null),
    [true, true, false],
  );
  assert.equal(session(home).oldViews, undefined, 'the permission ends when the views are up to date');
});

function plan(t, { parts = OLD, turns = {}, extra } = {}) {
  const home = tempDir(t, 'plan-hold-turns-');
  seed(home, extra);
  const { views, at, become } = fakeViews(parts);
  const ran = [];
  const turn = (name) => async (body, given) => {
    await freshViews({ home, root: home, views }, session(home));
    ran.push([name, body, given]);
    await turns[name]?.();
    return { done: name };
  };
  const all = { '/plan/impact': turn('/plan/impact'), '/plan/mockup': turn('/plan/mockup') };
  return { home, views, at, become, ran, held: heldTurns({ home, root: home, views, turns: all }) };
}

test('a held turn keeps the words of the owner, and runs by itself when the views are up to date', async (t) => {
  const { home, held, become, ran, views } = plan(t);
  const given = { extra: 'the picture', attach: [] };
  const body = { id: 's1', ask: 'Fewer files', uploads: ['big'] };
  assert.deepEqual(await held.run('/plan/impact', body, given), { held: true });
  const shown = viewsFor(session(home), views);
  assert.deepEqual([shown.state, shown.hold], ['behind', true]);
  assert.deepEqual(shown.waits, [{ path: '/plan/impact', ask: 'Fewer files', screen: null }]);
  become({ ...OLD, ux: { state: 'ok' } });
  await settled();
  assert.equal(ran.length, 0);
  become(OK);
  await settled();
  assert.deepEqual(ran, [['/plan/impact', { id: 's1', ask: 'Fewer files' }, given]]);
  assert.equal(session(home).heldTurns, undefined);
});

test('a turn held before a restart goes on after it', async (t) => {
  const heldTurn = { path: '/plan/impact', body: { id: 's1' }, given: {} };
  const { become, ran } = plan(t, { extra: { heldTurns: [heldTurn] } });
  become(OK);
  await settled();
  assert.equal(ran.length, 1);
});

test('one press updates the views with the planning model, and holds the turn that is due', async (t) => {
  const { home, held, at, become, ran } = plan(t, {
    extra: { model: 'opus', effort: 'high', provider: 'claude', scopeState: 'approved', draft: { tickets: [] } },
  });
  held.act({ ...session(home), screens: [] }, 'update');
  assert.deepEqual(at.updates, [{ by: { model: 'opus', effort: 'high', provider: 'claude' } }]);
  assert.deepEqual(
    session(home).heldTurns.map((turn) => turn.path),
    ['/plan/impact'],
  );
  become(OK);
  await settled();
  assert.equal(ran.length, 1);
});

test('drawing on the old views runs the held turn at once and says so', async (t) => {
  const { home, held, ran, views } = plan(t);
  await held.run('/plan/mockup', { id: 's1', undrawn: true });
  held.act(session(home), 'old');
  await settled();
  assert.deepEqual(ran, [['/plan/mockup', { id: 's1', undrawn: true }, {}]]);
  const shown = viewsFor(session(home), views);
  assert.deepEqual([shown.hold, shown.old], [false, true]);
});

test('a held turn that fails later leaves its cause in the plan, never a raw error', async (t) => {
  const fails = [new PlanError(422, 'The answer of the planner could not be read.'), new Error('spawn ENOENT')];
  const { home, held, become, views } = plan(t, {
    turns: {
      '/plan/impact': async () => {
        throw fails.shift();
      },
    },
  });
  await held.run('/plan/impact', { id: 's1' });
  become(OK);
  await settled();
  assert.equal(viewsFor(session(home), views).error, 'The answer of the planner could not be read.');
  become(OLD);
  await held.run('/plan/impact', { id: 's1' });
  become(OK);
  await settled();
  assert.equal(viewsFor(session(home), views).error, 'The turn stopped before it ended.');
});

test('a plan says how many of its drawings were made on old views', async (t) => {
  const { home, views } = plan(t, { parts: OK });
  patchSession({ home, id: 's1', patch: () => ({ mockupVersions: { board: { 1: { oldViews: { files: 3 } } } } }) });
  const mockups = [{ screen: 'board', shipping: [1], versions: [{ version: 1, oldViews: { files: 3 } }] }];
  assert.equal(viewsFor({ ...session(home), mockups }, views).drawnOld, 1);
});
