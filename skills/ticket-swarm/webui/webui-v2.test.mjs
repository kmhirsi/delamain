// The Web UI v2 shell at /: the files, the router and `--shot --view`. The page is in webui-v2-page.test.mjs.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { startServer } from './webui-server.mjs';

const HERE = import.meta.dirname;
const FIXTURE = path.join(HERE, '..', 'fixtures', 'webui');
const V2 = path.join(HERE, 'v2');
const VIEWS = ['map', 'feature', 'inbox', 'plan', 'agents', 'insights', 'health'];
const TYPES = { '.mjs': /^text\/javascript/u, '.css': /^text\/css/u };

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function fixtureCopy(t) {
  const root = tempDir(t, 'webui-v2-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** The fake `exec` and `spawn`: the shell starts no process. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

/** A server on a copy of the fixture that starts no process. Returns its URL with no final slash. */
async function webui(t) {
  const root = fixtureCopy(t);
  const home = tempDir(t, 'webui-v2-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

/** GET with the path sent as it is: `fetch` would remove the `..` segments first. */
async function rawGet(url, route) {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path: route, timeout: 5000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] ?? '', body }));
    });
    req.on('timeout', () => {
      req.destroy(new Error(`no answer for ${route}`));
    });
    req.on('error', reject);
    req.end();
  });
}

/** The modules and styles of the `v2/` folder, as paths with `/`. */
const assets = () =>
  readdirSync(V2, { recursive: true })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => Object.hasOwn(TYPES, path.extname(file)) && !file.endsWith('.test.mjs'));

void test('GET / serves the v2 page', async (t) => {
  const url = await webui(t);
  const page = await rawGet(url, '/');
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/html/u);
  assert.equal(page.body, readFileSync(path.join(V2, 'index.html'), 'utf8'));
});

void test('each module and style of v2/ is served with its type', async (t) => {
  const url = await webui(t);
  const files = assets();
  for (const view of VIEWS) {
    assert.ok(files.includes(`views/${view}.mjs`), `v2/views/${view}.mjs exists`);
  }
  assert.ok(files.includes('router.mjs'), 'v2/router.mjs exists');
  for (const file of files) {
    const answer = await rawGet(url, `/v2/${file}`);
    assert.equal(answer.status, 200, file);
    assert.match(answer.type, TYPES[path.extname(file)], file);
    assert.equal(answer.body, readFileSync(path.join(V2, file), 'utf8'), file);
  }
});

void test('every module the page imports is served, as a browser resolves it', async (t) => {
  const url = await webui(t);
  const queue = assets()
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => `/v2/${file}`);
  const seen = new Set(queue);
  const broken = [];
  for (const route of queue) {
    const answer = await rawGet(url, route);
    if (answer.status !== 200 || !TYPES['.mjs'].test(answer.type)) {
      broken.push(route);
      continue;
    }
    const specs = answer.body.matchAll(/^(?:import|export)\s(?:[^'";]*?\sfrom\s)?\s*['"](\.{0,2}\/[^'"]+)['"]/gmu);
    for (const [, spec] of specs) {
      const target = new URL(spec, `${url}${route}`).pathname;
      if (seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  assert.deepEqual(broken, []);
});

void test('a path outside the v2/ folder, or with no file, gives 404', async (t) => {
  assert.ok(existsSync(path.join(V2, 'index.html')), 'v2/index.html exists');
  const url = await webui(t);
  const outside = [
    '/v2/../webui-server.mjs',
    '/v2/%2e%2e/webui-server.mjs',
    '/v2/..%2fwebui-server.mjs',
    '/v2/%2e%2e%2fwebui-server.mjs',
    '/v2/..%5cwebui-server.mjs',
    '/v2/views/..%2f..%2fwebui-server.mjs',
    `/v2/${path.join(HERE, 'webui-server.mjs').replaceAll('\\', '/')}`,
    '/v2/nope.mjs',
    '/v2/views',
    '/v2/%zz.mjs',
  ];
  for (const route of outside) {
    const answer = await rawGet(url, route);
    assert.equal(answer.status, 404, route);
  }
  const alive = await rawGet(url, '/');
  assert.equal(alive.status, 200, 'the server still answers');
});

void test('parseHash reads the view, the argument and the query', async () => {
  const router = await import('./v2/router.mjs');
  assert.deepEqual(router.VIEWS, VIEWS);
  for (const view of VIEWS) {
    assert.equal(router.parseHash(`#${view}`).view, view);
  }
  for (const hash of ['', '#', '#nope', '#constructor', '#__proto__']) {
    assert.equal(router.parseHash(hash).view, 'map', `hash "${hash}"`);
  }
  const feature = router.parseHash('#feature/312');
  assert.equal(feature.view, 'feature');
  assert.equal(String(feature.arg), '312');
  const asked = router.parseHash('#inbox?ticket=201');
  assert.equal(asked.view, 'inbox');
  assert.equal(new URLSearchParams(asked.query).get('ticket'), '201');
});

// A stand-in for playwright-core: it records the theme and the address of the shot, and draws nothing.
const FAKE_BROWSER = `
import { appendFileSync } from 'node:fs';
const log = (entry) => appendFileSync(process.env.SHOT_LOG, JSON.stringify(entry) + '\\n');
const any = (own) =>
  new Proxy(own, { get: (o, key) => (key in o ? o[key] : key === 'then' ? undefined : async () => {}) });
const page = any({
  on: () => {},
  goto: async (url) => log({ url }),
  evaluate: async () => 'Fake GPU',
});
const context = (options) => {
  log({ theme: options?.colorScheme });
  return any({ newPage: async () => page });
};
export const chromium = {
  launch: async () => any({ newContext: async (options) => context(options), newPage: async () => page }),
};
`;

/** Runs `webui.mjs --shot` with the fake browser. Returns what the browser was asked for. */
function shot(t, args) {
  const dir = tempDir(t, 'webui-v2-shot-');
  const fake = pathToFileURL(path.join(dir, 'fake.mjs')).href;
  writeFileSync(path.join(dir, 'fake.mjs'), FAKE_BROWSER);
  writeFileSync(
    path.join(dir, 'hooks.mjs'),
    `export const resolve = (name, context, next) =>
  name === 'playwright-core' ? { url: ${JSON.stringify(fake)}, shortCircuit: true } : next(name, context);\n`,
  );
  writeFileSync(
    path.join(dir, 'register.mjs'),
    "import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n",
  );
  const log = path.join(dir, 'shot.log');
  const hook = pathToFileURL(path.join(dir, 'register.mjs')).href;
  const own = ['--shot', path.join(dir, 'out.png'), '--root', fixtureCopy(t)];
  const argv = ['--import', hook, path.join(HERE, '..', 'webui.mjs'), ...own, ...args];
  execFileSync(process.execPath, argv, { env: { ...process.env, SHOT_LOG: log }, timeout: 45e3 });
  const entries = readFileSync(log, 'utf8').trim().split('\n');
  return Object.assign({}, ...entries.map((entry) => JSON.parse(entry)));
}

void test('--shot --view <name> shoots that view of the page in the theme', { timeout: 60e3 }, (t) => {
  const asked = shot(t, ['--view', 'inbox', '--theme', 'dark']);
  const url = new URL(asked.url);
  assert.match(url.pathname, /^\/(?:v2)?$/u);
  assert.equal(url.hash, '#inbox');
  assert.equal(asked.theme, 'dark');
});

void test('--shot with no --view shoots the Map', { timeout: 60e3 }, (t) => {
  const asked = shot(t, []);
  const url = new URL(asked.url);
  assert.equal(url.pathname, '/');
  assert.ok(['', '#map'].includes(url.hash), `hash "${url.hash}"`);
});
