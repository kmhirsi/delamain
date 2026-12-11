// `ticket.places` (#239): the files a ticket in progress changed, mapped to areas of the map snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { placesOf } from './webui-places.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    delete process.env[name];
  }
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const put = (dir, file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const exec = (file, args, opts) => execFileSync(file, args, { encoding: 'utf8', ...opts });

const snapshot = {
  sha: 'x',
  parts: [
    { name: 'Saves', interfaceFiles: ['saves/index.mjs'], areas: ['Store'] },
    { name: 'Web UI', interfaceFiles: [], areas: ['Hud'] },
  ],
  areas: [
    { name: 'Store', part: 'Saves', files: ['saves/index.mjs', 'saves/store.mjs'] },
    { name: 'Hud', part: 'Web UI', files: ['webui/hud.mjs'] },
  ],
  files: [
    { path: 'saves/index.mjs', part: 'Saves', area: 'Store', lines: 1 },
    { path: 'saves/store.mjs', part: 'Saves', area: 'Store', lines: 1 },
    { path: 'webui/hud.mjs', part: 'Web UI', area: 'Hud', lines: 1 },
  ],
};

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'places-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'commit.gpgsign', 'false');
  put(root, 'saves/index.mjs', 'a\n');
  put(root, 'saves/store.mjs', 'a\n');
  put(root, 'webui/hud.mjs', 'a\n');
  put(root, 'misc/odd.mjs', 'a\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  const tree = path.join(root, '.claude', 'worktrees', 't239-coder');
  git(root, 'worktree', 'add', '-q', '-b', 'ticket/239-coder', tree, 'main');
  git(tree, 'config', 'user.email', 't@t');
  git(tree, 'config', 'user.name', 't');
  git(tree, 'config', 'commit.gpgsign', 'false');
  return { root, tree };
}

const ticket = { n: 239, phase: 'coding', base: 'main' };
const byArea = (places) => Object.fromEntries(places.map((p) => [p.area, p]));

test('a committed change and an uncommitted one in two areas are two places', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  git(tree, 'add', '.');
  git(tree, 'commit', '-qm', 'store');
  put(tree, 'webui/hud.mjs', 'b\n');
  const places = await placesOf({ root, ticket, snapshot, exec });
  assert.equal(places.length, 2);
  const area = byArea(places);
  assert.equal(area.Store.part, 'Saves');
  assert.deepEqual(area.Store.files, ['saves/store.mjs']);
  assert.equal(area.Store.interface, false);
  assert.equal(area.Hud.part, 'Web UI');
  assert.deepEqual(area.Hud.files, ['webui/hud.mjs']);
});

test('a changed interface file sets interface on its place', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/index.mjs', 'b\n');
  const places = await placesOf({ root, ticket, snapshot, exec });
  assert.equal(places.length, 1);
  assert.equal(places[0].interface, true);
});

test('a file not on the map goes to Not on the map', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'misc/odd.mjs', 'b\n');
  const places = await placesOf({ root, ticket, snapshot, exec });
  assert.equal(places.length, 1);
  assert.equal(places[0].part, 'Not on the map');
  assert.deepEqual(places[0].files, ['misc/odd.mjs']);
});

test('a done ticket has no places', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  const places = await placesOf({ root, ticket: { ...ticket, phase: 'done' }, snapshot, exec });
  assert.deepEqual(places, []);
});

test('with no map doc the places are the top folders', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  put(tree, 'webui/hud.mjs', 'b\n');
  const places = await placesOf({ root, ticket, snapshot: null, exec });
  assert.deepEqual(places.map((p) => p.part).toSorted(), ['saves', 'webui']);
  const saves = places.find((p) => p.part === 'saves');
  assert.deepEqual(saves.files, ['saves/store.mjs']);
});

// #244: places are cached between model builds.
const counting = () => {
  const calls = [];
  const fn = (file, args, opts) => {
    calls.push(args[0]);
    return exec(file, args, opts);
  };
  return { calls, fn };
};
const until = async (fn, ms = 15000) => {
  const v = await fn();
  if (v || ms <= 0) {
    return v;
  }
  await new Promise((r) => setTimeout(r, 250));
  return until(fn, ms - 250);
};

test('two builds in a row with nothing changed reuse the first places', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  const c = counting();
  const now = Date.now();
  const first = await placesOf({ root, ticket, snapshot, exec: c.fn, now });
  const used = c.calls.length;
  assert.ok(used > 0);
  const second = await placesOf({ root, ticket, snapshot, exec: c.fn, now: now + 1000 });
  assert.deepEqual(second, first);
  assert.ok(c.calls.length - used < used, `second build ran ${c.calls.length - used} git calls`);
  assert.ok(c.calls.length - used <= 1);
});

test('a new commit on the ticket branch shows on a later build', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  git(tree, 'add', '.');
  git(tree, 'commit', '-qm', 'store');
  const c = counting();
  await placesOf({ root, ticket, snapshot, exec: c.fn });
  put(tree, 'webui/hud.mjs', 'b\n');
  git(tree, 'add', '.');
  git(tree, 'commit', '-qm', 'hud');
  const seen = await until(async () => {
    const places = await placesOf({ root, ticket, snapshot, exec: c.fn });
    return places.some((p) => p.area === 'Hud');
  });
  assert.ok(seen);
});

test('a new uncommitted file shows on a later build', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  const c = counting();
  await placesOf({ root, ticket, snapshot, exec: c.fn });
  put(tree, 'webui/hud.mjs', 'b\n');
  const seen = await until(async () => {
    const places = await placesOf({ root, ticket, snapshot, exec: c.fn });
    return places.some((p) => p.area === 'Hud');
  });
  assert.ok(seen);
});

test('a ticket not in progress runs no git', async (t) => {
  const { root } = repo(t);
  const c = counting();
  await placesOf({ root, ticket: { ...ticket, phase: 'done' }, snapshot, exec: c.fn });
  await placesOf({ root, ticket: { ...ticket, phase: 'new' }, snapshot, exec: c.fn });
  assert.equal(c.calls.length, 0);
});

// #245: a build after the status TTL with nothing changed runs only `git status`, and keeps the same places array.
test('a build a minute later with nothing changed runs only git status and keeps the same places', async (t) => {
  const { root, tree } = repo(t);
  put(tree, 'saves/store.mjs', 'b\n');
  const c = counting();
  const now = Date.now();
  const first = await placesOf({ root, ticket, snapshot, exec: c.fn, now });
  const used = c.calls.length;
  assert.ok(used > 0);
  const later = await placesOf({ root, ticket, snapshot, exec: c.fn, now: now + 60e3 });
  const extra = c.calls.slice(used);
  assert.equal(later, first, 'the same places array, so nothing downstream sees a change');
  assert.ok(extra.length <= 1, `the build ran ${extra.length} git calls: ${extra.join(', ')}`);
  assert.ok(
    extra.every((call) => String(call).includes('status')),
    `only git status ran: ${extra.join(', ')}`,
  );
});
