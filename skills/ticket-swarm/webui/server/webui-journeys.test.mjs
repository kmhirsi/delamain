import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureIn } from '../../journeys/own-repo.mjs';
import { journeyFile, journeyRoutes, journeyStatus } from './webui-journeys.mjs';

function repo(t, { report = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'journeys-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  if (report) {
    writeFileSync(path.join(root, '.claude', 'journeys', 'index.html'), '<h1>report</h1>');
  }
  writeFileSync(path.join(root, 'secret.html'), 'nope');
  return root;
}

const noGit = () => {
  throw new Error('not a git repository');
};

async function serve(t, root, git = noGit, own = true) {
  const spawned = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    spawned.push({ command, args, options, child });
    return child;
  };
  const routes = journeyRoutes({ root, spawn, git, own });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(418);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, spawned };
}

void test('journeyFile names files inside the journeys folder only', (t) => {
  const root = repo(t);
  assert.equal(journeyFile(root, '/journeys/')?.file, path.resolve(root, '.claude/journeys/index.html'));
  assert.equal(journeyFile(root, '/journeys/a/shot.png')?.type, 'image/png');
  assert.equal(journeyFile(root, '/journeys/a/step/000.jpg')?.type, 'image/jpeg');
  assert.equal(journeyFile(root, '/journeys/../../secret.html'), null);
  assert.equal(journeyFile(root, '/journeys/%2e%2e/%2e%2e/secret.html'), null);
  assert.equal(journeyFile(root, '/journeys/run.sh'), null);
});

void test('GET /journeys/index.html serves the report, and a missing file is a 404', async (t) => {
  const { base } = await serve(t, repo(t));
  const report = await fetch(`${base}/journeys/index.html`);
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-type'), /^text\/html/u);
  assert.equal(await report.text(), '<h1>report</h1>');
  assert.equal((await fetch(`${base}/journeys/missing.html`)).status, 404);
  assert.equal((await fetch(`${base}/journeys/%2e%2e/%2e%2e/secret.html`)).status, 418);
  assert.equal((await fetch(`${base}/other`)).status, 418);
});

void test('POST /journeys/run starts one capture, and the status says it runs until it ends', async (t) => {
  const root = repo(t, { report: false });
  const { base, spawned } = await serve(t, root);
  assert.deepEqual(await (await fetch(`${base}/journeys/status`)).json(), {
    report: false,
    at: null,
    running: false,
    perf: false,
    freshness: null,
    variants: null,
    capture: null,
    walk: null,
    run: null,
    earlier: [],
  });
  const post = () =>
    fetch(`${base}/journeys/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: '{}',
    });
  assert.equal((await post()).status, 202);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].args[0], captureIn(root), 'the capture of the repo itself, not of the installed app');
  assert.equal(spawned[0].options.cwd, root);
  const busy = await (await fetch(`${base}/journeys/status`)).json();
  assert.equal(busy.running, true);
  assert.deepEqual(busy.capture.stories, [], 'every story');
  assert.equal(busy.capture.parent, null);
  assert.deepEqual([busy.run.kind, busy.run.status], ['capture', 'running'], 'the run panel shows the capture');
  assert.equal((await post()).status, 409, 'a second run waits for the first');
  spawned[0].child.emit('exit', 0);
  const ended = await (await fetch(`${base}/journeys/status`)).json();
  assert.equal(ended.running, false);
  assert.equal(ended.run.status, 'failed', 'it ended without writing the report');
  const foreign = await fetch(`${base}/journeys/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: '{}',
  });
  assert.equal(foreign.status, 403);
  assert.equal(spawned.length, 1);
});

const V2 = 'skills/ticket-swarm/webui/v2/';
const stamp = {
  version: 1,
  commit: 'c1',
  at: '2026-12-01T10:00:00.000Z',
  places: { plan: [`${V2}views/plan/`], command: [`${V2}shell/`] },
  stories: {
    'plan-a-feature': { commit: 'c1', at: '2026-12-01T10:00:00.000Z', places: ['plan'] },
    'run-a-command': { commit: 'c1', at: '2026-12-01T10:00:00.000Z', places: ['command'] },
  },
};

function appGit(world) {
  const calls = [];
  const git = (...args) => {
    calls.push(args.join(' '));
    if (args[0] === 'rev-parse') return `${world.head}\n`;
    if (args[0] === 'log') return `\u0001${world.head}\u0002Change ${world.head}\n\n${world.files.join('\n')}\n`;
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  return { git, calls };
}

void test('the status of a report with no stamp says it has none', async (t) => {
  const { base } = await serve(t, repo(t), appGit({ head: 'h1', files: [] }).git);
  const { freshness } = await (await fetch(`${base}/journeys/status`)).json();
  assert.deepEqual(freshness, {
    stamp: null,
    head: 'h1',
    at: null,
    commitsSince: null,
    places: [],
    stale: [],
    unknown: [],
  });
});

void test('the status says which places changed since the capture, worked out again only for a new HEAD', async (t) => {
  const root = repo(t);
  const file = path.join(root, '.claude', 'journeys', 'capture.json');
  writeFileSync(file, JSON.stringify(stamp));
  const world = { head: 'h1', files: [`${V2}views/plan/plan.mjs`] };
  const { git, calls } = appGit(world);
  const { base } = await serve(t, root, git);
  const status = async () => (await (await fetch(`${base}/journeys/status`)).json()).freshness;
  const first = await status();
  assert.deepEqual(first.stamp, { commit: 'c1', at: stamp.at });
  assert.equal(first.head, 'h1');
  assert.equal(first.commitsSince, 1);
  assert.deepEqual(first.places, [
    {
      id: 'plan',
      files: [`${V2}views/plan/plan.mjs`],
      commits: 1,
      log: [{ sha: 'h1', subject: 'Change h1' }],
      folders: [`${V2}views/plan/`],
      stories: ['plan-a-feature'],
    },
    { id: 'command', files: [], commits: 0, log: [], folders: [`${V2}shell/`], stories: [] },
  ]);
  assert.deepEqual(first.stale, ['plan-a-feature']);
  const logs = () => calls.filter((call) => call.startsWith('log')).length;
  assert.equal(logs(), 1);
  await status();
  assert.equal(logs(), 1, 'the same HEAD and stamp ask git for HEAD only');
  world.head = 'h2';
  world.files = [`${V2}shell/shell.css`];
  assert.deepEqual((await status()).stale, ['run-a-command']);
  assert.equal(logs(), 2, 'a new HEAD is worked out again');
  writeFileSync(file, JSON.stringify({ ...stamp, commit: 'c2', stories: {} }));
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual((await status()).stamp, { commit: 'c2', at: stamp.at }, 'a new stamp is read again');
});

void test('a capture that runs outside the Web UI, such as the re-capture after a landing, counts as running', async (t) => {
  const root = repo(t);
  writeFileSync(path.join(root, '.claude', 'journeys.running.json'), JSON.stringify({ pid: process.pid, stories: [] }));
  const { base, spawned } = await serve(t, root);
  assert.equal((await (await fetch(`${base}/journeys/status`)).json()).running, true);
  const run = await fetch(`${base}/journeys/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: '{}',
  });
  assert.equal(run.status, 409);
  assert.equal(spawned.length, 0);
});

void test('POST /journeys/run captures the stories its body names, and refuses anything but story ids', async (t) => {
  const root = repo(t);
  const { base, spawned } = await serve(t, root);
  const post = (body) =>
    fetch(`${base}/journeys/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify(body),
    });
  assert.equal((await post({ stories: ['--out', 'x'] })).status, 400);
  assert.equal((await post({ stories: 'plan-a-feature' })).status, 400);
  assert.equal(spawned.length, 0);
  const run = await post({ stories: ['plan-a-feature', 'run-a-command'] });
  assert.equal(run.status, 202);
  assert.deepEqual(spawned[0].args.slice(1), ['plan-a-feature', 'run-a-command']);
  assert.deepEqual((await run.json()).capture.stories, ['plan-a-feature', 'run-a-command']);
  spawned[0].child.emit('exit', 0);
});

void test('the status says how far a capture got, and which landing started it', async (t) => {
  const root = repo(t);
  writeFileSync(
    path.join(root, '.claude', 'journeys.running.json'),
    JSON.stringify({ pid: process.pid, stories: ['a', 'b', 'c'], since: '2026-12-15T10:00:00.000Z', parent: 400 }),
  );
  const { base } = await serve(t, root);
  const capture = async () => (await (await fetch(`${base}/journeys/status`)).json()).capture;
  assert.deepEqual(await capture(), {
    stories: ['a', 'b', 'c'],
    parent: 400,
    since: '2026-12-15T10:00:00.000Z',
    n: 0,
    story: null,
  });
  const out = [
    'capture: stories a, b, c',
    'capture: screens desktop-dark, mobile-dark',
    'desktop-dark: Plan a feature',
    '  step one',
    'mobile-dark: Plan a feature',
    'desktop-dark: Run a command',
  ];
  writeFileSync(path.join(root, '.claude', 'journeys.out'), `${out.join('\n')}\n`);
  const { n, story } = await capture();
  assert.deepEqual({ n, story }, { n: 2, story: 'Run a command' }, 'the furthest variant counts');
});

void test('in another repo, a run walks the app with the explorer, for every story', async (t) => {
  const root = repo(t, { report: false });
  const { base, spawned } = await serve(t, root, noGit, false);
  const post = await fetch(`${base}/journeys/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ stories: ['visit-start'] }),
  });
  assert.equal(post.status, 202);
  assert.equal(spawned.length, 1);
  assert.match(spawned[0].args[0], /explore[\\/]explore\.mjs$/u);
  assert.deepEqual(spawned[0].args.slice(1), ['--repo', path.resolve(root)]);
  spawned[0].child.emit('exit', 0);
});

void test('in this repo, whose pictures come from the stories, an old walk of the explorer is not shown', (t) => {
  const root = repo(t);
  writeFileSync(path.join(root, '.claude', 'journeys', 'explore.json'), JSON.stringify({ ok: false, reason: 'x' }));
  assert.equal(journeyStatus(root, { git: noGit, own: true }).walk, null);
  assert.equal(journeyStatus(root, { git: noGit, own: false }).walk.reason, 'x');
});

void test('the status carries what the last walk of the app found', async (t) => {
  const root = repo(t);
  const { base } = await serve(t, root, noGit, false);
  const walkFile = path.join(root, '.claude', 'journeys', 'explore.json');
  const walk = async () => (await (await fetch(`${base}/journeys/status`)).json()).walk;
  assert.equal(await walk(), null);
  writeFileSync(walkFile, JSON.stringify({ ok: false, reason: 'No web app found in this repo.' }));
  assert.deepEqual(await walk(), { ok: false, reason: 'No web app found in this repo.' });
  writeFileSync(walkFile, '{ not json');
  assert.equal(await walk(), null);
});
