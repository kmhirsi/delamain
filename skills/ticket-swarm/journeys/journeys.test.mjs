import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { validateProof } from '../runner/interface-files.mjs';
import { cardOf, contextOf, stories } from './capture.mjs';
import { KINDS, SCHEMES, TARGETS, VARIANTS, folderOf, notesFor, stepFor } from './targets.mjs';
import { COVERAGE } from './coverage.mjs';
import { FEATURE, LOOK, SCENES, SESSION, scene, writeRepo, writeScene } from './demo.mjs';
import { CATEGORIES } from './places.mjs';
import { FRAME_MS, thin } from './reel.mjs';
import { codeOf } from './watch.mjs';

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

const CHILDREN = { busy: 7, turn: 4 };

test('a scene with the feature on the board has it under its number, with its tickets', () => {
  for (const name of SCENES.slice(SCENES.indexOf('planned'))) {
    const { data } = scene(name);
    assert.equal(data.boards[FEATURE].parent.n, FEATURE, name);
    assert.equal(data.boards[FEATURE].children.length, CHILDREN[name] ?? 3, name);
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

test('the question scene asks the owner with options, an hour after a feature merged', () => {
  const { data, swarm } = scene('question');
  const asks = Object.keys(swarm).filter((file) => path.dirname(file) === 'ask');
  assert.equal(asks.length, 1);
  const request = JSON.parse(swarm[asks[0]]);
  assert.equal(request.source, 'ask');
  assert.ok(request.options.includes(request.default));
  assert.equal(data.features.length, 2);
  assert.equal(data.features[1].parent.pr.state, 'MERGED');
  assert.ok(Date.parse(data.now) - Date.parse(data.features[1].parent.closedAt) < 24 * 3600 * 1000);
});

test('the paused scene has a pause file, and the running one none', () => {
  const pause = `p${FEATURE}.pause.json`;
  assert.equal(JSON.parse(scene('paused').swarm[pause]).by, 'user');
  assert.equal(scene('running').swarm[pause], undefined);
});

test('in the stopped scene the last ticket stopped, and the log says so before the run ended', () => {
  const { swarm } = scene('stopped');
  const run = JSON.parse(swarm[`p${FEATURE}.json`]);
  assert.equal(run.tickets[15].phase, 'exhausted');
  const log = swarm[`p${FEATURE}.log`];
  assert.match(log, /#15 STOP exhausted: /u);
  assert.ok(log.indexOf('STOP') < log.indexOf('FINISHED'));
  assert.equal(swarm[`p${FEATURE}.alive`], undefined);
});

test('the repo of the unhealthy scene fails one blocking check, and names the command that fixes it', () => {
  assert.deepEqual(failing('planned'), []);
  const [check, ...rest] = failing('unhealthy');
  assert.deepEqual(rest, []);
  assert.equal(typeof check.fix.command, 'string');
});

test('the demo repo carries its own git identity, so a commit from the page works on any machine', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    const root = writeRepo(home);
    const own = (key) => execFileSync('git', ['config', '--local', key], { cwd: root, encoding: 'utf8' }).trim();
    assert.deepEqual([own('user.name'), own('user.email')], ['Demo', 'demo@example.com']);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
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

test('the loose scene has one ticket of no feature, and no feature', () => {
  const { data } = scene('loose');
  assert.deepEqual(data.boards, {});
  assert.equal(data.features.length, 1);
  assert.equal(data.features[0].parent, null);
  assert.equal(data.features[0].children.length, 1);
});

const last = (name) => scene(name).sessions[SESSION].draft.tickets.at(-1);

test('the warned draft has a ticket with no test seam, and the fixed one a suggestion that has it', () => {
  assert.match(last('draft').body, /## Test seam/u);
  assert.doesNotMatch(last('warned').body, /## Test seam/u);
  assert.doesNotMatch(last('fixed').body, /## Test seam/u);
  assert.match(last('fixed').suggestion.ticket.body, /## Test seam/u);
});

test('the pr scene has a valid proof with a picture of each side', () => {
  const { swarm } = scene('pr');
  const dir = path.join('proofs', `p${FEATURE}`, 'pr-1');
  const proof = JSON.parse(swarm[path.join(dir, 'proof.json')]);
  assert.deepEqual(validateProof(proof), []);
  for (const file of proof.scenarios.flatMap((s) => s.before.files.concat(s.after.files))) {
    assert.equal(swarm[path.join(dir, file)].subarray(1, 4).toString(), 'PNG', file);
  }
});

test('a ticket for a person waits with a valid demo of its own in the turn scene', () => {
  const { data, swarm } = scene('turn');
  const { children } = data.boards[FEATURE];
  assert.equal(children.find((c) => c.n === LOOK.n).planned, 'Human');
  const proof = JSON.parse(swarm[path.join('proofs', `p${FEATURE}`, `human-${LOOK.n}-1`, 'proof.json')]);
  assert.deepEqual(validateProof(proof), []);
});

const landingOf = (name) => JSON.parse(scene(name).swarm[`p${FEATURE}-landing.json`]);

test('the landing scene waits for CI and the demo; the ready one has both, and the screens', () => {
  const lands = landingOf('landing');
  assert.equal(lands.step, 'ci');
  assert.equal(lands.demo.state, 'run');
  assert.ok(lands.checks.some((check) => check.bucket === 'pending'));
  const ready = landingOf('ready');
  assert.equal(ready.step, 'ready');
  assert.equal(ready.demo.verdict, 'PASS');
  assert.ok(ready.checks.every((check) => check.bucket === 'pass'));
  const { swarm, walks } = scene('ready');
  const map = JSON.parse(swarm[path.join('captures', `p${FEATURE}`, 'map.json')]);
  for (const { places } of Object.values(map.maps)) {
    for (const { shot } of places.filter((place) => !place.absent)) {
      assert.ok(swarm[path.join('captures', `p${FEATURE}`, shot)], shot);
      assert.ok(walks[shot], shot);
    }
  }
});

test('the ready scene has the branch of the feature, with what it changes', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    const root = writeRepo(home);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    writeScene(root, 'ready');
    assert.equal(git('diff', '--name-only', 'main', `parent/${FEATURE}`), 'notes/src/settings.js');
    assert.equal(git('branch', '--show-current'), 'main');
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('the ticket in review has a branch with what it changes, in the scenes that read it', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    const root = writeRepo(home);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    for (const name of ['review', 'tour']) {
      writeScene(root, name);
      assert.equal(git('diff', '--name-only', `parent/${FEATURE}...ticket/14`), 'notes/src/settings.js', name);
      assert.equal(git('rev-parse', `parent/${FEATURE}`), git('rev-parse', 'main'), name);
    }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('writeScene points the app at a worktree of each ticket at work, and drops the pointers after', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'journeys-test-'));
  try {
    writeScene(root, 'running');
    const pointers = path.join(root, '.git', 'worktrees');
    assert.deepEqual(readdirSync(pointers).toSorted(), ['t13-coder', 't14-coder']);
    const tree = path.dirname(readFileSync(path.join(pointers, 't14-coder', 'gitdir'), 'utf8').trim());
    assert.ok(existsSync(path.join(tree, 'src', 'settings.js')));
    writeScene(root, 'shipped');
    assert.equal(existsSync(pointers), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

test('each story opens on each target in each scheme', async () => {
  for (const story of await stories()) {
    for (const { target, scheme } of VARIANTS) {
      const { theme, size, scale, options } = contextOf(story, { target, scheme });
      assert.equal(theme, scheme, story.id);
      assert.ok(Number.isInteger(size.width) && Number.isInteger(size.height), `${story.id}: size`);
      assert.ok(scale >= 1, `${story.id}: scale`);
      assert.deepEqual(options.viewport, size, story.id);
      assert.equal(options.colorScheme, scheme, story.id);
    }
  }
});

test('a capture with no target or scheme is of the reference target in the first scheme', () => {
  const { theme, size, scale, options } = contextOf({ id: 'plain' });
  assert.equal(theme, 'dark');
  assert.deepEqual(size, { width: 1280, height: 800 });
  assert.equal(scale, 1);
  assert.equal(options.isMobile, false);
});

test('the Mobile web target is a phone with touch', () => {
  const { theme, size, scale, options } = contextOf({ id: 'p' }, { target: 'web-mobile', scheme: 'light' });
  assert.equal(theme, 'light');
  assert.deepEqual(size, { width: 390, height: 844 });
  assert.equal(scale, 2);
  assert.equal(options.hasTouch, true);
  assert.equal(options.isMobile, true);
});

test('contextOf refuses a scheme or a target the app does not have', () => {
  assert.throws(() => contextOf({ id: 'x' }, { scheme: 'sepia' }), /no theme "sepia"/u);
  assert.throws(() => contextOf({ id: 'x' }, { target: 'mobile' }), /no target "mobile"/u);
});

test('the app has a reference target and a phone, each in a dark and a light scheme', () => {
  assert.deepEqual(
    TARGETS.map((one) => one.id),
    ['web-pc', 'web-mobile'],
  );
  assert.deepEqual(SCHEMES, ['dark', 'light']);
  assert.equal(VARIANTS.length, 4);
  assert.equal(folderOf(VARIANTS[0].key), '');
  assert.equal(folderOf('web-mobile-light'), 'variants/web-mobile-light');
  assert.ok(TARGETS.every((one) => KINDS.some((kind) => kind.id === one.id)));
});

test('a step is done another way on a target, or says why the target has none of it', () => {
  const step = { id: 'tray', trigger: '#bell', on: { 'web-mobile': { trigger: '#tab' } } };
  assert.deepEqual(stepFor(step, 'web-pc'), { id: 'tray', trigger: '#bell' });
  assert.deepEqual(stepFor(step, 'web-mobile'), { id: 'tray', trigger: '#tab' });
  const keys = { id: 'enter', on: { 'web-mobile': { none: 'A phone has no keyboard.' } } };
  assert.equal(stepFor(keys, 'web-mobile').none, 'A phone has no keyboard.');
  assert.equal(stepFor(keys, 'web-pc').none, undefined);
});

test('each story names a way or a reason only for a target of the app', async () => {
  const ids = new Set(TARGETS.map((one) => one.id));
  for (const story of await stories()) {
    for (const one of [story, ...story.steps]) {
      for (const [target, how] of Object.entries(one.on ?? {})) {
        assert.ok(ids.has(target), `${story.id}: no target ${target}`);
        assert.ok(
          how.none === undefined || (typeof how.none === 'string' && how.none.length > 10),
          `${story.id}: reason`,
        );
      }
    }
  }
});

test('the card of a phone journey shows its first three shots, a desktop one its first', () => {
  const steps = ['a', 'b', 'c', 'd'].map((id) => ({ id, shot: `${id}.png`, notes: [], anchors: {} }));
  const phone = cardOf({ id: 'p', story: 'P', size: { width: 390, height: 844 }, steps });
  assert.deepEqual(phone.covers, ['p/a.png', 'p/b.png', 'p/c.png']);
  assert.equal(phone.cover, 'p/a.png');
  const desk = cardOf({ id: 'd', story: 'D', steps });
  assert.deepEqual(desk.covers, ['d/a.png']);
  assert.deepEqual(desk.size, { width: 1280, height: 800 });
  assert.equal(desk.theme, 'dark');
  assert.equal(desk.steps, 4);
});

test('the card counts the notes whose element is gone', () => {
  const steps = [{ id: 'a', shot: 'a.png', notes: [{ on: 'x' }, { on: 'y' }], anchors: { x: {}, y: null } }];
  assert.equal(cardOf({ id: 'j', story: 'J', steps }).stale, 1);
});

test('each story is of one of the categories of the map of the journeys', async () => {
  const known = new Set(CATEGORIES.map((category) => category.id));
  for (const story of await stories()) {
    assert.ok(known.has(story.category), `${story.id}: category ${story.category}`);
  }
});

test('a part of the coverage map is of one place at most, and no two parts of the same place', () => {
  const places = COVERAGE.map((part) => part.place).filter(Boolean);
  assert.ok(places.length > 0);
  assert.ok(places.every((place) => /^[a-z]+$/u.test(place)));
  assert.equal(new Set(places).size, places.length);
});

test('a phone drops the notes whose control it does not show; the reference keeps them so a stale pin is seen', () => {
  const notes = [{ on: 'list' }, { on: 'head' }];
  const anchors = { head: { x: 0 } };
  assert.deepEqual(notesFor(notes, anchors, 'web-pc'), notes);
  assert.deepEqual(notesFor(notes, anchors, 'web-mobile'), [{ on: 'head' }]);
});

test('on Mobile web the codebase structure step settles on the count of findings, as on a PC', async () => {
  const story = (await stories()).find((one) => one.id === 'codebase');
  assert.ok(story, 'the codebase story exists');
  const structure = story.steps.find((one) => one.id === 'structure');
  assert.equal(stepFor(structure, 'web-mobile').settle, 'main .cb-look');
  assert.equal(stepFor(structure, 'web-pc').settle, 'main .cb-look');
});

test('on Mobile web the four Inbox stories open the Inbox from its tab, never the bell or the tray, with no step none', async () => {
  const ids = ['answer', 'question', 'deny', 'allow-tray'];
  const all = await stories();
  for (const id of ids) {
    const story = all.find((one) => one.id === id);
    assert.ok(story, `${id} story exists`);
    for (const step of story.steps) {
      const phone = stepFor(step, 'web-mobile');
      const trigger = String(phone.trigger ?? '');
      assert.ok(!trigger.includes('#inbox-bell'), `${id}/${step.id}: trigger names the bell`);
      assert.ok(!trigger.includes('#inbox-tray'), `${id}/${step.id}: trigger names the tray`);
      assert.equal(phone.none, undefined, `${id}/${step.id}: marked none on Mobile web`);
      assert.ok(!/tray/i.test(String(phone.caption ?? '')), `${id}/${step.id}: caption speaks of a tray on a phone`);
    }
    const tray = story.steps.find((one) => one.id === 'tray');
    assert.ok(tray, `${id} has a tray step`);
    const phoneTray = stepFor(tray, 'web-mobile');
    assert.ok(
      String(phoneTray.trigger).includes('a.phone[href="#inbox"]'),
      `${id}/tray: the phone trigger is not the Inbox tab`,
    );
  }
});

const coverageEntry = (url) => ({
  url,
  source: 'function a() {}',
  functions: [{ functionName: 'a', ranges: [{ startOffset: 0, count: 1 }] }],
});

test('the code a walk reached skips a script whose URL is a file path, such as the probe', () => {
  const code = codeOf([coverageEntry('/home/runner/work/probe.js'), coverageEntry('http://127.0.0.1:1/v2/app.mjs')]);
  assert.deepEqual(Object.keys(code), ['v2/app.mjs']);
});

test('the Remote control story sets it up at the PC and is a tour of the phone, on the stand-in of Tailscale', async () => {
  const { default: story } = await import('./stories/remote.mjs');
  assert.deepEqual(Object.keys(story.remote), ['web-pc', 'web-mobile']);
  const on = (target) =>
    story.steps
      .map((step) => stepFor(step, target))
      .filter((step) => !step.none)
      .map((step) => step.id);
  const only = (one, other) => on(one).filter((id) => !on(other).includes(id));
  assert.deepEqual(only('web-pc', 'web-mobile'), ['setup', 'sign-in', 'https', 'phone-app', 'on', 'code', 'connected']);
  assert.ok(
    ['transcript', 'changed-file', 'agent-file', 'sheet', 'repos', 'switch', 'off-yes'].every((id) =>
      only('web-mobile', 'web-pc').includes(id),
    ),
  );
});
