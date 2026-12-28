import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { makeViews } from './webui-plan-views.mjs';

const OK = { state: 'ok' };
const NONE = { state: 'none', cause: 'not-made' };

function rootFor(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'plan-views-'));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  mkdirSync(path.join(root, 'skills', 'ticket-swarm', 'journeys', 'stories'), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const moment = async () =>
  new Promise((done) => {
    setTimeout(done, 20);
  });

const recordOf = (root) => JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'views-update.json'), 'utf8'));

function stories(root, ids) {
  const dir = path.join(root, 'skills', 'ticket-swarm', 'journeys', 'stories');
  ids.forEach((id) => writeFileSync(path.join(dir, `${id}.mjs`), ''));
}

function stamp(root, ids) {
  const all = Object.fromEntries(ids.map((id) => [id, { commit: 'old' }]));
  writeFileSync(
    path.join(root, '.claude', 'journeys', 'capture.json'),
    JSON.stringify({ version: 1, stories: all, places: {} }),
  );
}

function fakes(root, { stale = [], unknown = [], map = OK, ui = OK, walk = null, report = true, own = true } = {}) {
  const at = { stale, unknown, map, head: 'one', capturing: false, captured: [], mapped: [], status: 'done' };
  const views = makeViews({
    root,
    own,
    inGit: () => true,
    headOf: async () => at.head,
    pause: async () =>
      new Promise((done) => {
        setTimeout(done, 1);
      }),
    journeys: () => ({
      report,
      at: '2026-12-24T10:00:00.000Z',
      walk: at.walk ?? walk,
      freshness: {
        stamp: true,
        head: at.head,
        at: '2026-12-24T10:00:00.000Z',
        places: [{ id: 'board', commits: 41 }],
        stale: at.stale,
        unknown: at.unknown,
        commitsSince: 265,
      },
      run: { status: at.status, failed: 0, bars: [] },
    }),
    capturing: () => (at.capturing ? { pid: 1 } : null),
    capture: (...given) => {
      at.captured.push(given[3]);
      at.onCapture?.();
      return true;
    },
    mapFact: async () => at.map,
    uiFact: async () => ui,
    updateMap: async (given) => {
      at.mapped.push(given);
      await at.onMap?.();
    },
    mapRuns: () => [],
  });
  return { at, views };
}

const BEHIND = { state: 'behind', missing: 49, gone: 0, files: ['a.mjs'] };

test('a repo with no map, no pictures and no page is not behind: its plans go on', async (t) => {
  const root = rootFor(t);
  const { views, at } = fakes(root, { report: false, map: NONE, ui: { state: 'none', cause: 'no-ui' }, own: false });
  assert.equal(await views.look(), 'ok');
  assert.deepEqual(views.now().parts.ux, { state: 'none', cause: 'not-made' });
  await views.begin({ model: 'tier3' });
  assert.deepEqual([at.captured, at.mapped], [[], []], 'nothing is made that the repo never had');
});

test('a repo without an app to photograph says so', async (t) => {
  const walk = { ok: false, app: null, reason: 'Delamain found no app here.' };
  const { views } = fakes(rootFor(t), { report: false, walk, own: false });
  await views.look();
  assert.deepEqual(views.now().parts.ux, { state: 'none', cause: 'no-app', say: 'Delamain found no app here.' });
});

test('a folder that git does not know holds nothing', async (t) => {
  const views = makeViews({ root: rootFor(t), own: false, inGit: () => false });
  assert.equal(await views.look(), 'ok');
  assert.equal(views.now().parts.map.cause, 'no-git');
});

test('only the stories whose code changed are captured again, and a deleted story is left out', async (t) => {
  const root = rootFor(t);
  stories(root, ['board', 'plan', 'health']);
  stamp(root, ['board', 'plan', 'health', 'deleted']);
  const { at, views } = fakes(root, { stale: ['board', 'deleted'], unknown: ['plan'] });
  assert.equal(await views.look(), 'behind');
  const { ux } = views.now().parts;
  assert.deepEqual([ux.behind, ux.total, ux.commits, ux.whole], [2, 3, 265, false]);
  at.onCapture = () => {
    at.stale = [];
    at.unknown = [];
  };
  await views.update();
  assert.deepEqual(at.captured, [['board', 'plan']]);
  assert.equal(views.now().state, 'ok');
});

test('when every story is behind the capture names every one of them, and no story that was never captured', async (t) => {
  const root = rootFor(t);
  stories(root, ['board', 'plan']);
  stamp(root, ['board', 'plan']);
  const { at, views } = fakes(root, { stale: ['board', 'plan'] });
  at.onCapture = () => (at.stale = []);
  await views.look();
  assert.equal(views.now().parts.ux.whole, true);
  await views.update();
  assert.deepEqual(at.captured, [['board', 'plan']]);
});

test('two plans share one update, run with the planning model of the plan that started it', async (t) => {
  const { at, views } = fakes(rootFor(t), { map: BEHIND });
  const gate = Promise.withResolvers();
  at.onMap = async () => {
    await gate.promise;
    at.map = OK;
  };
  const by = { model: 'opus', effort: 'high', provider: 'claude' };
  const first = views.begin(by);
  await moment();
  const second = views.update({ by: { model: 'haiku' } });
  await moment();
  assert.equal(views.now().state, 'running');
  assert.equal(views.now().parts.map.state, 'running');
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(at.mapped.length, 1);
  assert.deepEqual([at.mapped[0].by, at.mapped[0].dryRun, at.mapped[0].whole], [by, true, true]);
  assert.equal(views.now().state, 'ok');
  assert.deepEqual(views.now().parts.map.did, { placed: 49, gone: 0 });
});

test('a failed update says the cause in plain words, keeps the raw text for the log, and can be tried again', async (t) => {
  const { at, views } = fakes(rootFor(t), { map: BEHIND });
  at.onMap = async () => {
    throw new Error('Command failed: claude -p\nClaude AI usage limit reached|1700000000');
  };
  await views.look();
  await views.update();
  const { map } = views.now().parts;
  assert.equal(views.now().state, 'failed');
  assert.equal(map.why, 'The model has reached its usage limit.');
  assert.match(map.log, /usage limit reached/u);
  at.onMap = async () => {
    at.map = OK;
  };
  await views.update();
  assert.equal(views.now().state, 'ok');
});

test('an update that ends with the view still behind is failed, not run for ever', async (t) => {
  const { at, views } = fakes(rootFor(t), { map: BEHIND });
  await views.look();
  await views.update();
  assert.equal(at.mapped.length, 1);
  assert.equal(views.now().parts.map.state, 'failed');
  assert.match(views.now().parts.map.why, /still behind/u);
});

test('a commit that lands during the update gets one more round', async (t) => {
  const { at, views } = fakes(rootFor(t), { map: BEHIND });
  at.onMap = async () => {
    at.map = at.mapped.length > 1 ? OK : BEHIND;
    at.head = `after ${at.mapped.length}`;
  };
  await views.look();
  await views.update();
  assert.equal(at.mapped.length, 2);
  assert.equal(views.now().state, 'ok');
});

test('an update that a restart cut off is shown as stopped, and starts again on a press', async (t) => {
  const root = rootFor(t);
  const cut = { pid: 999_999_999, startedAt: new Date().toISOString(), endedAt: null, head: 'one' };
  writeFileSync(
    path.join(root, '.claude', 'swarm', 'views-update.json'),
    JSON.stringify({ ...cut, parts: { map: { state: 'running' } } }),
  );
  const { at, views } = fakes(root, { map: BEHIND });
  await views.look();
  assert.equal(views.now().parts.map.state, 'stopped');
  assert.equal(views.now().state, 'failed');
  at.onMap = async () => {
    at.map = OK;
  };
  await views.update();
  assert.equal(views.now().state, 'ok');
  assert.ok(recordOf(root).endedAt);
});

test('a capture that runs already is waited for, not started twice', async (t) => {
  const root = rootFor(t);
  stories(root, ['board']);
  stamp(root, ['board']);
  const { at, views } = fakes(root, { stale: ['board'] });
  at.capturing = true;
  await views.look();
  assert.equal(views.now().parts.ux.state, 'running');
  setTimeout(() => {
    at.stale = [];
    at.capturing = false;
  }, 20);
  await views.update();
  assert.deepEqual(at.captured, []);
  assert.equal(views.now().state, 'ok');
});

test('a repo that turns the recapture off starts no Chrome by itself, and one press still does', async (t) => {
  const root = rootFor(t);
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { recapture: false } }));
  stories(root, ['board']);
  stamp(root, ['board']);
  const { at, views } = fakes(root, { stale: ['board'] });
  at.onCapture = () => (at.stale = []);
  await views.begin();
  assert.deepEqual([at.captured, views.now().state], [[], 'behind']);
  await views.update();
  assert.deepEqual([at.captured.length, views.now().state], [1, 'ok']);
});
