import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { STORIES, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { cheapestModel, configOf } from '../../health/index.mjs';
import { getProvider } from '../../providers/index.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';
import { placesOf, storiesRun } from './webui-codebase-stories.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const NEW_STORIES = `${STORIES.trimEnd()}\n\n### Export a save\n\nThe player exports a save to share it.\n`;
const REVISED = `${NEW_STORIES.trimEnd()}\n\n### Change the sound\n\nThe player turns the sound off.\n`;
const GAP = '"game export" is a surface of Command line, and no story starts on it.';

const storiesFile = (root) => path.join(root, 'docs', 'STORIES.md');
const read = (root) => (existsSync(storiesFile(root)) ? readFileSync(storiesFile(root), 'utf8') : null);
const status = (root) => git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':!.claude');

function repoWith(t, stories, places = null) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  if (stories === null) {
    rmSync(storiesFile(repo.root));
  } else {
    writeFileSync(storiesFile(repo.root), stories);
  }
  git(repo.root, 'add', '-A');
  git(repo.root, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'The stories of the test');
  if (places) {
    mkdirSync(path.join(repo.root, '.claude', 'journeys'), { recursive: true });
    writeFileSync(path.join(repo.root, '.claude', 'journeys', 'map.json'), JSON.stringify(places));
  }
  return repo.root;
}

function fakeRun(...answers) {
  const calls = [];
  const run = async (options) => {
    calls.push(options);
    const stories = answers[Math.min(calls.length, answers.length) - 1];
    return { status: 'pass', detail: '', stories, notes: `notes ${calls.length}`, costUsd: 0.25 };
  };
  return { run, calls };
}

const snapshotWith =
  (...texts) =>
  async () => ({ findings: texts.map((text) => ({ kind: 'surface-no-story', text })) });

const MAP_JSON = {
  maps: {
    'web-pc-dark': {
      places: [
        { id: 'home', name: 'Home', kind: 'view' },
        { id: 'settings', name: 'Settings', kind: 'dialog', in: 'home' },
        { id: 'gone', name: 'Gone', kind: 'view', absent: true },
      ],
    },
  },
};

void test('a first draft returns the diff, the cost and the notes, and writes nothing', async (t) => {
  const root = repoWith(t, null);
  const { run, calls } = fakeRun(NEW_STORIES);
  const answer = await storiesRun({ root, mode: 'first', dryRun: true, run });
  assert.equal(calls.length, 1);
  assert.match(answer.diff, /^\+### Export a save/mu);
  assert.equal(answer.cost, 0.25);
  assert.equal(answer.notes, 'notes 1');
  assert.equal(answer.draft.changes.stories['export-a-save'].mark, 'new');
  assert.ok(answer.draft.stories.some((story) => story.name === 'Export a save'));
  assert.equal(read(root), null);
  assert.equal(status(root), '');
  assert.equal(calls[0].model, 'tier3');
  assert.match(calls[0].prompt, /First stories/u);
  assert.match(calls[0].prompt, /<doc path="docs\/MAP\.md">/u);
});

void test('the places a walk reached go into the prompt, and an absent place does not', async (t) => {
  const root = repoWith(t, null, MAP_JSON);
  assert.deepEqual(placesOf(root), ['home: Home (view)', 'settings: Settings (dialog, in home)']);
  const { run, calls } = fakeRun(NEW_STORIES);
  await storiesRun({ root, mode: 'first', dryRun: true, run });
  assert.match(calls[0].prompt, /- settings: Settings \(dialog, in home\)/u);
  assert.doesNotMatch(calls[0].prompt, /Gone/u);
});

void test('accept writes docs/STORIES.md as drafted', async (t) => {
  const root = repoWith(t, null);
  const { run } = fakeRun(NEW_STORIES);
  await storiesRun({ root, mode: 'first', dryRun: true, run });
  await storiesRun({ root, mode: 'first', dryRun: false, run });
  assert.equal(read(root).trimEnd(), NEW_STORIES.trimEnd());
});

void test('an update with no gap asks no agent and has nothing to change', async (t) => {
  const root = repoWith(t, STORIES);
  const { run, calls } = fakeRun(NEW_STORIES);
  const answer = await storiesRun({ root, mode: 'update', dryRun: true, run, snapshotOf: snapshotWith() });
  assert.equal(calls.length, 0);
  assert.equal(answer.diff, '');
});

void test('an update sends only the gaps, keeps the rest word for word, on the cheapest model', async (t) => {
  const root = repoWith(t, STORIES);
  const { run, calls } = fakeRun(NEW_STORIES);
  await storiesRun({ root, mode: 'update', dryRun: true, run, snapshotOf: snapshotWith(GAP) });
  const { prompt, model } = calls[0];
  assert.ok(prompt.includes(`- ${GAP}`));
  assert.match(prompt, /word for word/u);
  assert.equal(model, cheapestModel(getProvider(configOf(root))));
});

void test('an update with no stories doc asks to write them first', async (t) => {
  const root = repoWith(t, null);
  const { run } = fakeRun(NEW_STORIES);
  await assert.rejects(
    storiesRun({ root, mode: 'update', dryRun: true, run, snapshotOf: snapshotWith(GAP) }),
    /write the stories first/u,
  );
});

void test('a remark redrafts from the draft, keeps the diff against the doc, and adds the cost', async (t) => {
  const root = repoWith(t, STORIES);
  const { run, calls } = fakeRun(NEW_STORIES, REVISED);
  await storiesRun({ root, mode: 'first', dryRun: true, run });
  const answer = await storiesRun({ root, mode: 'first', dryRun: true, run, remark: 'Add the sound setting.' });
  assert.match(calls[1].prompt, /Mode: Revise/u);
  assert.match(calls[1].prompt, /<remark>\nAdd the sound setting\.\n<\/remark>/u);
  assert.ok(calls[1].prompt.includes('### Export a save'), 'the draft goes back to the agent');
  assert.match(answer.diff, /^\+### Export a save/mu);
  assert.match(answer.diff, /^\+### Change the sound/mu);
  assert.equal(answer.cost, 0.5);
  assert.equal(answer.notes, 'notes 2');
  await storiesRun({ root, mode: 'first', dryRun: false, run });
  assert.equal(read(root).trimEnd(), REVISED.trimEnd());
});

void test('a remark with no draft, or an accept with none, is refused', async (t) => {
  const root = repoWith(t, STORIES);
  const { run } = fakeRun(NEW_STORIES);
  await assert.rejects(storiesRun({ root, mode: 'update', dryRun: true, run, remark: 'More.' }), { status: 409 });
  await assert.rejects(storiesRun({ root, mode: 'update', dryRun: false, run }), { status: 409 });
  assert.equal(read(root), STORIES);
});

void test('a draft of a doc that changed since is dropped, not written', async (t) => {
  const root = repoWith(t, STORIES);
  const { run } = fakeRun(NEW_STORIES);
  await storiesRun({ root, mode: 'first', dryRun: true, run });
  writeFileSync(storiesFile(root), `${STORIES}\nA line of the owner.\n`);
  await assert.rejects(storiesRun({ root, mode: 'first', dryRun: false, run }), { status: 409 });
  assert.match(read(root), /A line of the owner/u);
});

void test('POST /codebase/stories is routed, and refuses a remark sent to accept', async (t) => {
  const root = repoWith(t, STORIES);
  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(418).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (body) =>
    fetch(`${origin}/codebase/stories`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body),
    });
  const bodies = [
    { mode: 'bogus', dryRun: true },
    { mode: 'first', dryRun: false, remark: 'More.' },
    { mode: 'first', dryRun: true, remark: 'x'.repeat(4001) },
  ];
  const answers = await Promise.all(bodies.map(post));
  assert.deepEqual(
    answers.map((answer) => answer.status),
    [400, 400, 400],
  );
  assert.equal(read(root), STORIES);
});

void test('the real links of a draft are in its diff, and an accept writes them on the map', async (t) => {
  const root = repoWith(t, STORIES);
  const mapFile = path.join(root, 'docs', 'MAP.md');
  const before = readFileSync(mapFile, 'utf8');
  const link = { part: 'Rendering', kind: 'messages', where: 'rendering/settings-view.mjs', for: 'Physics' };
  const contracts = [link, { ...link, where: 'rendering/none.mjs' }];
  const run = async () => ({ status: 'pass', stories: NEW_STORIES, notes: '', contracts, costUsd: 0 });
  const line = 'Contract: messages, rendering/settings-view.mjs, for Physics';
  const draft = await storiesRun({ root, mode: 'first', dryRun: true, run });
  assert.ok(draft.diff.includes(`+${line}`));
  assert.ok(!draft.diff.includes('none.mjs'), 'a file that does not exist is no contract');
  assert.equal(readFileSync(mapFile, 'utf8'), before);
  await storiesRun({ root, mode: 'first', dryRun: true, run, remark: 'Shorter.' });
  await storiesRun({ root, mode: 'first', dryRun: false, run });
  assert.equal(readFileSync(mapFile, 'utf8').split(line).length, 2, 'one line, once');
  assert.equal(readFileSync(mapFile, 'utf8').replace(`${line}\n`, ''), before);
});
