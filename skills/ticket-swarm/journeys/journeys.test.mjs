import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { stories } from './capture.mjs';
import { COVERAGE } from './coverage.mjs';
import { FEATURE, SCENES, SESSION, scene, writeRepo, writeScene } from './demo.mjs';
import { FRAME_MS, thin } from './reel.mjs';

const frame = (at, byte) => ({ at, data: Buffer.from([byte]) });

test('thin keeps the first and the last frame, and drops a frame that says nothing new', () => {
  const reel = [frame(0, 1), frame(FRAME_MS, 1), frame(2 * FRAME_MS, 2), frame(3 * FRAME_MS, 2)];
  assert.deepEqual(
    thin(reel).map((f) => f.at),
    [0, 2 * FRAME_MS, 3 * FRAME_MS],
  );
});

test('thin drops a frame that comes too soon after the one before', () => {
  const reel = [frame(0, 1), frame(5, 2), frame(FRAME_MS, 3), frame(FRAME_MS + 5, 4)];
  assert.deepEqual(
    thin(reel).map((f) => f.at),
    [0, FRAME_MS, FRAME_MS + 5],
  );
});

test('thin of an empty reel is empty', () => {
  assert.deepEqual(thin([]), []);
});

test('a scene with the feature on the board has it under its number, with three tickets', () => {
  for (const name of SCENES.slice(SCENES.indexOf('planned'))) {
    const { data } = scene(name);
    assert.equal(data.boards[FEATURE].parent.n, FEATURE, name);
    assert.equal(data.boards[FEATURE].children.length, 3, name);
    assert.equal(data.features[0], data.boards[FEATURE], name);
    assert.deepEqual(new Set(data.features), new Set(Object.values(data.boards)), name);
  }
});

const failing = (name) => scene(name).data.health.checks.filter((check) => check.status !== 'pass');

test('the tour has a second feature, already merged', () => {
  const { features } = scene('tour').data;
  assert.equal(features.length, 2);
  assert.equal(features[1].parent.pr.state, 'MERGED');
});

test('the repo of the unhealthy scene fails one blocking check, and names the command that fixes it', () => {
  assert.deepEqual(failing('planned'), []);
  const [check, ...rest] = failing('unhealthy');
  assert.deepEqual(rest, []);
  assert.equal(typeof check.fix.command, 'string');
});

test('writeRepo makes a checkout with the app in a subfolder, so the Web UI reads the recorded data', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    const root = writeRepo(home);
    assert.equal(path.dirname(root), home);
    assert.ok(existsSync(path.join(home, '.git')));
    assert.ok(existsSync(path.join(root, 'docs', 'MAP.md')));
    const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
    assert.ok(files.includes('src/app.js'));
    for (const file of files) {
      assert.ok(existsSync(path.join(root, file)), file);
    }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('each line of the coverage map names a step that exists, or says why no journey shows it', async () => {
  const steps = new Set((await stories()).flatMap((story) => story.steps.map((step) => `${story.id}/${step.id}`)));
  for (const { area, features } of COVERAGE) {
    for (const item of features) {
      if (item.at === null) {
        assert.ok(item.gap, `${area}: ${item.feature}: gap`);
      } else {
        assert.ok(steps.has(item.at), `${area}: ${item.feature}: no step ${item.at}`);
      }
    }
  }
});

test('the journeys have an order, each its own', async () => {
  const orders = (await stories()).map((story) => story.order);
  assert.ok(orders.every(Number.isInteger));
  assert.equal(new Set(orders).size, orders.length);
});

test('the scenes before the tickets have an empty board', () => {
  for (const name of ['empty', 'asking', 'draft']) {
    assert.deepEqual(scene(name).data.features, [], name);
  }
  assert.deepEqual(scene('empty').sessions, {});
  assert.equal(scene('asking').sessions[SESSION].state, 'asking');
  assert.equal(scene('draft').sessions[SESSION].draft.tickets.length, 3);
});

test('a ticket is blocked only by tickets of the feature', () => {
  const { children } = scene('planned').data.boards[FEATURE];
  const numbers = new Set(children.map((c) => c.n));
  for (const child of children) {
    assert.ok(child.blockedBy.every((n) => numbers.has(n)));
  }
});

test('the feature is closed and merged in the last scene', () => {
  const { parent, children } = scene('shipped').data.boards[FEATURE];
  assert.equal(parent.state, 'CLOSED');
  assert.equal(parent.pr.state, 'MERGED');
  assert.ok(children.every((c) => c.state === 'CLOSED'));
});

test('scene refuses a name it does not know', () => {
  assert.throws(() => scene('nowhere'), /No scene "nowhere"/u);
});

test('writeScene writes what the Web UI reads, and a later scene replaces the plan sessions', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    writeScene(root, 'asking');
    const plan = path.join(root, '.claude', 'swarm-plan', `${SESSION}.json`);
    assert.equal(JSON.parse(readFileSync(plan, 'utf8')).root, path.resolve(root));
    assert.ok(existsSync(path.join(root, '.claude', 'agents', 'swarm-coder.md')));
    writeScene(root, 'empty');
    assert.equal(existsSync(plan), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(root, 'webui-data.json'), 'utf8')).features, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('each story starts on a scene of the demo repo, and each note points at an anchor of its step', async () => {
  const folder = path.join(import.meta.dirname, 'stories');
  for await (const file of readdirSync(folder)) {
    const { default: story } = await import(pathToFileURL(path.join(folder, file)).href);
    assert.equal(story.id, path.basename(file, '.mjs'));
    assert.ok(SCENES.includes(story.scene), `${story.id}: scene`);
    assert.equal(new Set(story.steps.map((s) => s.id)).size, story.steps.length, `${story.id}: step ids`);
    for (const step of story.steps) {
      for (const note of step.notes ?? []) {
        assert.ok(Object.hasOwn(step.anchors ?? {}, note.on), `${story.id}/${step.id}: note on "${note.on}"`);
      }
    }
  }
});
