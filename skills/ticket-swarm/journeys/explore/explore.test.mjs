import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { VARIANTS } from '../targets.mjs';
import { kindOf, mapOf, mapsOf, nameOf, slugOf, stampOf, walkOf } from './build.mjs';
import { appsOf, foldersOf } from './detect.mjs';
import { DANGER, lockFlags, main, openedBy, reading, readsOf, runningApp, samePlace, startApp } from './explore.mjs';
import { budgetOf, cleanRoute, depthOf, routesIn, routesOf } from './routes.mjs';

const repo = (t, files) => {
  const root = mkdtempSync(path.join(tmpdir(), 'explore-'));
  // Windows frees the folder of a killed app a moment after the kill returns. Node 22 rmSync retries without waiting.
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return root;
};

const bin = process.platform === 'win32' ? '.cmd' : '';

void test('appsOf finds a Vite app in a workspace folder and starts it on the port it is given', (t) => {
  const root = repo(t, {
    'package.json': { name: 'mono', devDependencies: { typescript: '5' } },
    'apps/web/package.json': { name: 'web', devDependencies: { vite: '6' } },
    'apps/web/index.html': '<!doctype html>',
    [`node_modules/.bin/vite${bin}`]: '',
  });
  assert.deepEqual(foldersOf(root), ['.', 'apps/web']);
  const [app] = appsOf(root);
  assert.equal(app.dir, 'apps/web');
  assert.equal(app.framework, 'Vite');
  assert.equal(app.missing, null);
  const run = app.command('4173');
  assert.match(run.file, /vite(?:\.cmd)?$/u);
  assert.deepEqual(run.args, ['--port', '4173', '--strictPort', '--host', '127.0.0.1']);
});

void test('appsOf reads the workspace lists, and puts a Vite folder with a page before a root that only has the tool', (t) => {
  const app = { name: 'draw-app', devDependencies: { vite: '5' } };
  const tool = { name: 'mono', devDependencies: { vite: '5' } };
  const pnpm = repo(t, {
    'package.json': tool,
    'pnpm-workspace.yaml': 'packages:\n  - draw-app\n  # samples\n  - "examples/*"\n\noverrides:\n  - other\n',
    'draw-app/package.json': app,
    'draw-app/index.html': '<!doctype html>',
    'examples/one/package.json': { name: 'one' },
    'other/package.json': app,
  });
  assert.deepEqual(foldersOf(pnpm), ['.', 'draw-app', 'examples/one']);
  assert.deepEqual(
    appsOf(pnpm).map((one) => one.dir),
    ['draw-app', '.'],
  );
  const npm = repo(t, {
    'package.json': { ...tool, workspaces: ['./draw-app', '!old'] },
    'draw-app/package.json': app,
    'draw-app/index.html': '<!doctype html>',
  });
  assert.equal(appsOf(npm)[0].dir, 'draw-app');
});

void test('appsOf names a missing install instead of starting nothing', (t) => {
  const root = repo(t, { 'package.json': { name: 'site', dependencies: { next: '15' } } });
  const [app] = appsOf(root);
  assert.equal(app.framework, 'Next.js');
  assert.match(app.missing, /no node_modules/u);
});

void test('appsOf finds Flask and plain static pages, and nothing in an empty repo', (t) => {
  const flask = repo(t, { 'app.py': 'from flask import Flask\napp = Flask(__name__)\n' });
  const [one] = appsOf(flask);
  assert.equal(one.framework, 'Flask');
  assert.deepEqual(one.command('5001').args, ['-m', 'flask', '--app', 'app', 'run', '--port', '5001']);
  const pages = repo(t, { 'docs/index.html': '<!doctype html>' });
  assert.deepEqual(
    appsOf(pages).map((app) => [app.dir, app.kind]),
    [['docs', 'static']],
  );
  assert.deepEqual(appsOf(repo(t, { 'README.md': '# Notes' })), []);
});

void test('cleanRoute keeps plain pages and drops parameters, files and API paths', () => {
  assert.equal(cleanRoute('settings/'), '/settings');
  assert.equal(cleanRoute('/about?tab=1'), '/about');
  assert.equal(cleanRoute('#/cards'), '#/cards');
  assert.equal(cleanRoute('/users/:id'), null);
  assert.equal(cleanRoute('/blog/[slug]'), null);
  assert.equal(cleanRoute('/logo.svg'), null);
  assert.equal(cleanRoute('/api/items'), null);
});

void test('routesIn reads routes from router tables, links and server decorators', () => {
  const text = [
    "const routes = [{ path: '/decks' }, { path: '/decks/:id' }];",
    '<Route path="/settings" element={<Settings />} />',
    "createRoute('/play')",
    '<a href="/help">Help</a>',
    "navigate('/login')",
    "@app.get('/health')",
  ].join('\n');
  assert.deepEqual(routesIn(text).toSorted(), ['/decks', '/health', '/help', '/login', '/play', '/settings']);
});

void test('routesOf reads file routes and leaves out tests and the first page', (t) => {
  const root = repo(t, {
    'src/pages/index.astro': '',
    'src/pages/about.astro': '',
    'src/pages/blog/[slug].astro': '',
    'src/app.test.js': "navigate('/hidden')",
    'src/nav.js': "navigate('/contact')",
  });
  assert.deepEqual(routesOf(root), { routes: ['/about', '/contact'], files: 4 });
});

void test('budgetOf grows with the app and stays inside its bounds', () => {
  const small = budgetOf({ routes: 0, files: 10 });
  assert.equal(small.states, 24);
  assert.equal(small.seconds, 150);
  assert.equal(depthOf(1), 3);
  assert.equal(small.perRoot, 24);
  const large = budgetOf({ routes: 40, files: 5000 });
  assert.equal(large.states, 200);
  assert.equal(large.seconds, 1200);
  assert.equal(depthOf(9), 2);
  assert.equal(large.danger, 30);
  assert.equal(budgetOf({ routes: 2, files: 100, slow: 3 }).seconds, budgetOf({ routes: 2, files: 100 }).seconds * 3);
});

void test('DANGER marks controls that could change data, and leaves the rest', () => {
  for (const label of ['Delete deck', 'Log out', 'Sign out', 'Send', 'Buy now', 'Stop', 'Restart server', 'Approve']) {
    assert.match(label, DANGER);
  }
  for (const label of ['Decks', 'Open settings', 'Sender address', 'Next', 'Shutter', 'Emergency']) {
    assert.doesNotMatch(label, DANGER);
  }
});

const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.05 };
const explored = {
  states: [
    {
      index: 0,
      route: '/',
      heading: 'Home',
      dialog: '',
      title: 'App',
      parent: null,
      root: '/',
      via: null,
      file: 'explore/000.jpg',
      walk: { route: '/', presses: [] },
      controls: [],
    },
    {
      index: 1,
      route: '/',
      heading: 'Home',
      dialog: 'New deck',
      title: 'App',
      parent: 0,
      root: '/',
      via: { tag: 'button', label: 'New', nth: 0, box },
      file: 'explore/001.jpg',
      walk: { route: '/', presses: [{ tag: 'button', label: 'New', nth: 0 }] },
      controls: [],
    },
    {
      index: 2,
      route: '/settings',
      heading: 'Settings',
      dialog: '',
      title: 'App',
      parent: null,
      root: '/settings',
      via: null,
      file: 'explore/002.jpg',
      walk: { route: '/settings', presses: [] },
      controls: [],
    },
  ],
};

void test('walkOf names each place and keeps one story per start', () => {
  assert.equal(slugOf('New deck!', new Set(['new-deck'])), 'new-deck-2');
  assert.equal(nameOf({ heading: '', dialog: '', title: '', route: '/' }), 'Start');
  assert.equal(kindOf({ dialog: 'x' }, null), 'dialog');
  assert.equal(kindOf({ route: '/', expanded: true }, { route: '/' }), 'panel');
  const walk = walkOf(explored);
  assert.deepEqual(
    walk.places.map((place) => [place.id, place.kind]),
    [
      ['home', 'view'],
      ['new-deck', 'dialog'],
      ['settings', 'view'],
    ],
  );
  assert.deepEqual(
    walk.stories.map((story) => [story.id, story.places.length]),
    [
      ['visit-start', 2],
      ['visit-settings', 1],
    ],
  );
});

const state = (index, heading, parent, label) => ({
  index,
  heading,
  parent,
  root: '/',
  route: '/',
  via: label ? { label } : null,
});

void test('places with the same heading are told apart by what opens them', () => {
  const states = [
    state(0, 'Home', null, null),
    state(1, 'Settings', 0, 'Settings'),
    state(2, 'Settings', 1, 'Display'),
    state(3, 'Settings', 2, 'Light'),
    state(4, 'Settings', 3, 'Light'),
    state(5, 'Settings', 0, 'Settings'),
  ];
  assert.deepEqual(
    walkOf({ states }).places.map((place) => place.name),
    ['Home', 'Settings', 'Settings: Display', 'Settings: Light', 'Settings: Light (2)', 'Settings (2)'],
  );
});

void test('mapsOf draws the way pressed between places, and the stamp lists what was reached', () => {
  const walk = walkOf(explored);
  const seen = new Map(
    walk.places.map((place) => [
      place.id,
      {
        shot: place.state.file,
        via: place.state.via,
        controls: [
          { box, label: 'New' },
          { box, label: 'Help' },
        ],
      },
    ]),
  );
  const maps = mapsOf(walk, { [VARIANTS[0].key]: { seen, size: { width: 1280, height: 800 } } });
  const map = maps.maps[VARIANTS[0].key];
  assert.deepEqual(
    map.edges.map((edge) => edge.key),
    ['home>new-deck'],
  );
  const home = map.places.find((place) => place.id === 'home');
  assert.deepEqual(
    home.spots.map((spot) => [spot.label, spot.to]),
    [['New', 'new-deck']],
  );
  assert.deepEqual(
    home.gaps.map((gap) => gap.label),
    ['Help'],
  );
  assert.ok(map.stories.every((story) => story.base === 'explore'));
  const stamp = stampOf({ maps, folder: 'apps/web/', commit: 'abc', at: 'now' });
  assert.deepEqual(stamp.places, { home: ['apps/web/'], 'new-deck': ['apps/web/'], settings: ['apps/web/'] });
  assert.deepEqual(stamp.stories['visit-start'].places, ['home', 'new-deck']);
});

void test('lockFlags starts a second Vite beside the owner dev server only when Vite asks for it', () => {
  const held =
    'error when starting dev server:\nFound another Vite dev process for this project at http://localhost:5199/ (PID 27420). Pass --bypass-lock to bypass this check.';
  assert.deepEqual(lockFlags(held), ['--bypass-lock']);
  assert.equal(lockFlags('Error: Port 5173 is already in use'), null);
  assert.equal(lockFlags(''), null);
});

void test('a place a screen cannot reach, because a control of the way there is not on it, is a divergence', () => {
  const walk = walkOf(explored);
  const [first] = walk.places;
  const seen = new Map();
  const lost = new Map(walk.places.map((place) => [place.id, { kind: 'missing', label: 'New', tag: 'button' }]));
  const map = mapOf(walk, seen, { target: 'web-mobile', scheme: 'dark', size: { width: 390, height: 844 }, lost });
  const step = map.stories[0].steps[0];
  assert.equal(map.stories[0].steps.length > 0, true);
  assert.equal(step.state, 'diverged');
  assert.equal(step.why, 'New is not in the page.');
  assert.deepEqual(step.diverged, { kind: 'missing', label: 'New', selector: null, by: null, media: null });
  assert.ok(first);
  const none = mapOf(walk, seen, { target: 'web-mobile', scheme: 'dark', size: { width: 390, height: 844 } });
  assert.equal(none.stories[0].steps[0].state, 'unreached', 'with no reason found it stays not reached');
});

void test('runningApp takes an address of this computer and no other', () => {
  assert.equal(runningApp('http://localhost:3000/').base, 'http://localhost:3000');
  assert.equal(runningApp('http://127.0.0.1:8080/app/').base, 'http://127.0.0.1:8080/app');
  assert.equal(runningApp('http://localhost:3000', 'apps/web').app.dir, 'apps/web');
  assert.match(runningApp('https://example.com').error, /only walks an app on this computer, not example\.com/u);
  assert.equal(runningApp('localhost:3000').base, 'http://localhost:3000');
  assert.match(runningApp('file:///etc').error, /only walks an app on this computer/u);
  assert.match(runningApp('http://').error, /is not an address/u);
});

void test('a walk of a running app says so when nothing answers there', async (t) => {
  const root = repo(t, { 'package.json': { name: 'app' } });
  const said = [];
  const done = await main(['--repo', root, '--url', 'http://127.0.0.1:9'], (line) => said.push(line));
  assert.equal(done.ok, false);
  assert.equal(done.reason, 'Nothing answers at http://127.0.0.1:9. Start the app, then walk again.');
  assert.deepEqual(said, ['explore: walking the app that runs at http://127.0.0.1:9']);
});

const popupLook = (popups, dialog = '') => ({ fp: '', state: { popups, dialog }, controls: [] });

void test('a menu or picker that a control opens is a place named after it', () => {
  assert.equal(
    openedBy(popupLook(['Themes', 'Layout']), popupLook(['Themes']), 'Customize Layout').state.dialog,
    'Layout',
  );
  assert.equal(openedBy(popupLook(['']), popupLook([]), 'Manage').state.dialog, 'Manage');
  assert.equal(openedBy(popupLook(['Themes']), popupLook(['Themes']), 'Manage').state.dialog, '');
  assert.equal(openedBy(popupLook(['Themes'], 'Share'), popupLook([]), 'Manage').state.dialog, 'Share');
});

void test('an app that ignores the polite stop is stopped all the same', { timeout: 20e3 }, async (t) => {
  const deaf = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up')";
  const app = { dir: '.', command: () => ({ file: process.execPath, args: ['-e', deaf] }) };
  const server = startApp(repo(t, {}), app, 0);
  for await (const _ of Array.from({ length: 100 })) {
    if (server.log().includes('up')) {
      break;
    }
    await sleep(50);
  }
  assert.equal(server.exited(), null);
  server.stop();
  for await (const _ of Array.from({ length: 100 })) {
    if (server.exited() !== null) {
      break;
    }
    await sleep(100);
  }
  assert.notEqual(server.exited(), null);
});

void test('--reads takes one path, or all below it, and never everything', async (t) => {
  assert.equal(reading(['/api/query'], '/api/query'), true);
  assert.equal(reading(['/api/query'], '/api/query/save'), false);
  assert.equal(reading(['/api/query'], '/api/query-delete'), false);
  assert.equal(reading(['/api/read/*'], '/api/read/users'), true);
  assert.equal(reading(['/api/read/*'], '/api/reader'), false);
  assert.deepEqual(readsOf(['/api/query', '/api/read/*']).reads, ['/api/query', '/api/read/*']);
  for (const one of ['', '/', '/*', '//*', 'api/query', '/api/*/save', '*']) {
    assert.match(readsOf([one]).error, /--reads takes one path/u, JSON.stringify(one));
  }
  const done = await main(['--repo', repo(t, {}), '--reads', '/'], () => {});
  assert.equal(done.ok, false);
  assert.match(done.reason, /--reads takes one path/u);
});

const pageLook = (heads, labels, rest = {}) => ({
  fp: JSON.stringify({ route: '/', heads, dialog: '', popups: [], current: [], ...rest }),
  controls: labels.map((label) => ({ tag: 'button', label, nth: 0 })),
});

void test('a page is the same place when only its headings moved, and another one when its controls differ', () => {
  assert.equal(samePlace(pageLook(['Hello'], ['New']), pageLook(['Good evening'], ['New'])), true);
  assert.equal(samePlace(pageLook(['Hello'], ['New']), pageLook(['Sign in'], ['Continue'])), false);
  assert.equal(samePlace(pageLook(['Hello'], ['New'], { current: ['One'] }), pageLook(['Hello'], ['New'])), false);
});

const until = async (done) => {
  for await (const _ of Array.from({ length: 100 })) {
    if (done()) {
      break;
    }
    await sleep(80);
  }
};

const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

void test(
  'a helper that outlives the app it was started by is stopped too, and holds nothing open',
  { timeout: 20e3 },
  async (t) => {
    if (process.platform === 'win32') {
      t.diagnostic('Windows stops the whole tree of the app at once.');
    }
    const deaf = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('helper ' + process.pid)";
    const lead = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(deaf)}], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;
    const app = { dir: '.', command: () => ({ file: process.execPath, args: ['-e', lead] }) };
    const server = startApp(repo(t, {}), app, 0);
    const helper = () => Number(/helper (\d+)/u.exec(server.log())?.[1] ?? 0);
    await until(() => helper() > 0);
    assert.ok(helper() > 0, server.log());
    server.stop();
    await until(() => !alive(helper()));
    assert.equal(alive(helper()), false);
  },
);
