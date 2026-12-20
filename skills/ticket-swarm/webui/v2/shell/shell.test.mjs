import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { startServer } from '../../server/webui-server.mjs';
import { removeLater } from '../../../fixtures/remove-later.mjs';

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '/orbs.js'
      ? { url: 'data:text/javascript,export const MODE_FRAMES = {};', shortCircuit: true }
      : next(specifier, context),
});

const HERE = import.meta.dirname;
const FIXTURE = path.join(HERE, '..', '..', '..', 'fixtures', 'webui');
const V2 = path.join(HERE, '..');
const VIEWS = [
  'home',
  'map',
  'feature',
  'inbox',
  'plan',
  'agents',
  'insights',
  'health',
  'codebase',
  'design',
  'ui',
  'guide',
];
const TYPES = {
  '.mjs': /^text\/javascript/u,
  '.css': /^text\/css/u,
  '.png': /^image\/png/u,
  '.svg': /^image\/svg\+xml/u,
};
const LOGOS = ['claude', 'antigravity'];

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function fixtureCopy(t) {
  const root = tempDir(t, 'webui-v2-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

async function webui(t) {
  const root = fixtureCopy(t);
  const home = tempDir(t, 'webui-v2-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

async function rawGet(url, route) {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path: route, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => {
        chunks.push(chunk);
      });
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const type = res.headers['content-type'] ?? '';
        const cache = res.headers['cache-control'] ?? '';
        resolve({ status: res.statusCode, type, cache, bytes, body: bytes.toString('utf8') });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`no answer for ${route}`));
    });
    req.on('error', reject);
    req.end();
  });
}

const assets = () =>
  readdirSync(V2, { recursive: true })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => Object.hasOwn(TYPES, path.extname(file)) && !file.endsWith('.test.mjs'));

void test('GET / serves the v2 page', async (t) => {
  const url = await webui(t);
  const page = await rawGet(url, '/');
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/html/u);
  const withoutPreloads = page.body
    .replaceAll(/^[ \t]*<link rel="modulepreload"[^>]*>\r?\n/gmu, '')
    .replaceAll(/\/@[0-9a-f]{12}\//gu, '/');
  assert.equal(withoutPreloads, readFileSync(path.join(V2, 'shell', 'index.html'), 'utf8'));
});

void test('the page asks for its files under one version, and those answers are kept for good', async (t) => {
  const url = await webui(t);
  const page = await rawGet(url, '/');
  const versions = new Set(Array.from(page.body.matchAll(/(?:href|src)="\/@([0-9a-f]{12})\//gu), (m) => m[1]));
  assert.equal(versions.size, 1, 'one version for every file of the page');
  const [version] = versions;
  assert.doesNotMatch(page.body, /(?:href|src)="\/v2\//u, 'no file of the page is asked for without its version');
  assert.equal(page.cache, 'no-cache', 'the page itself is asked again each time');
  const kept = await rawGet(url, `/@${version}/v2/shell/shell.mjs`);
  assert.equal(kept.status, 200);
  assert.match(kept.cache, /immutable/u);
  assert.equal(kept.body, readFileSync(path.join(V2, 'shell', 'shell.mjs'), 'utf8'));
  const shared = await rawGet(url, `/@${version}/server/webui-ready.mjs`);
  assert.equal(shared.status, 200);
  const plain = await rawGet(url, '/v2/shell/shell.mjs');
  assert.equal(plain.cache, 'no-cache', 'a file asked without a version is asked again each time');
});

void test('each module and style of v2/ is served with its type', async (t) => {
  const url = await webui(t);
  const files = assets();
  for (const view of VIEWS) {
    assert.ok(files.includes(`views/${view}/${view}.mjs`), `v2/views/${view}/${view}.mjs exists`);
  }
  assert.ok(files.includes('shell/router.mjs'), 'v2/shell/router.mjs exists');
  for (const id of LOGOS) {
    assert.ok(files.includes(`shell/logos/${id}.png`), `v2/shell/logos/${id}.png exists`);
  }
  assert.ok(files.includes('shell/logos/delamain.svg'), 'v2/shell/logos/delamain.svg exists');
  for await (const file of files) {
    const answer = await rawGet(url, `/v2/${file}`);
    assert.equal(answer.status, 200, file);
    assert.match(answer.type, TYPES[path.extname(file)], file);
    assert.ok(answer.bytes.equals(readFileSync(path.join(V2, file))), `${file} is served byte for byte`);
  }
});

void test('every module the page imports is served, as a browser resolves it', async (t) => {
  const url = await webui(t);
  const queue = assets()
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => `/v2/${file}`);
  const seen = new Set(queue);
  const broken = [];
  for await (const route of queue) {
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
  assert.ok(existsSync(path.join(V2, 'shell', 'index.html')), 'v2/shell/index.html exists');
  const url = await webui(t);
  const outside = [
    '/v2/../webui-server.mjs',
    '/v2/%2e%2e/webui-server.mjs',
    '/v2/..%2fwebui-server.mjs',
    '/v2/%2e%2e%2fwebui-server.mjs',
    '/v2/..%5cwebui-server.mjs',
    '/v2/views/..%2f..%2fwebui-server.mjs',
    `/v2/${path.join(HERE, '..', '..', 'server', 'webui-server.mjs').replaceAll('\\', '/')}`,
    '/v2/nope.mjs',
    '/v2/views',
    '/v2/%zz.mjs',
  ];
  for await (const route of outside) {
    const answer = await rawGet(url, route);
    assert.equal(answer.status, 404, route);
  }
  const alive = await rawGet(url, '/');
  assert.equal(alive.status, 200, 'the server still answers');
});

void test('parseHash reads the view, the argument and the query', async () => {
  const router = await import('./router.mjs');
  assert.deepEqual([...router.VIEWS].toSorted(), [...VIEWS].toSorted());
  for (const view of VIEWS) {
    assert.equal(router.parseHash(`#${view}`).view, view);
  }
  for (const hash of ['', '#', '#nope', '#constructor', '#__proto__']) {
    assert.equal(router.parseHash(hash).view, 'home', `hash "${hash}"`);
  }
  const feature = router.parseHash('#feature/312');
  assert.equal(feature.view, 'feature');
  assert.equal(String(feature.arg), '312');
  const asked = router.parseHash('#inbox?ticket=201');
  assert.equal(asked.view, 'inbox');
  assert.equal(new URLSearchParams(asked.query).get('ticket'), '201');
});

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
  const argv = ['--import', hook, path.join(HERE, '..', '..', '..', 'webui.mjs'), ...own, ...args];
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

void test('--shot with no --view shoots the Home view', { timeout: 60e3 }, (t) => {
  const asked = shot(t, []);
  const url = new URL(asked.url);
  assert.equal(url.pathname, '/');
  assert.ok(['', '#home'].includes(url.hash), `hash "${url.hash}"`);
});

const STAND_IN_PROVIDER = {
  id: 'standin',
  displayName: 'Stand-in',
  models: [
    { tier: 'haiku', model: 'standin-haiku', label: 'Flash-Lite' },
    { tier: 'sonnet', model: 'standin-sonnet', label: 'Flash' },
    { tier: 'opus', model: 'standin-opus', label: 'Pro' },
  ],
  capabilities: { proactiveUsage: false, interactivePermissions: false },
};

const CLAUDE_PROVIDER = {
  id: 'claude',
  displayName: 'Claude Code',
  models: [
    { tier: 'haiku', model: 'haiku', label: 'Haiku' },
    { tier: 'sonnet', model: 'sonnet', label: 'Sonnet' },
    { tier: 'opus', model: 'opus', label: 'Opus' },
  ],
  capabilities: { proactiveUsage: true, interactivePermissions: true },
};

function makeModel(provider, extra = {}) {
  return {
    provider,
    status: {
      lead: 'blue',
      live: 1,
      agents: 2,
      free: 1,
      usage: 0.42,
      spendToday: 1.5,
      spendPerHour: 0.5,
      lastEvent: null,
    },
    runs: [{ key: 'p200', base: 'parent/200', live: true, died: false, old: false }],
    run: { base: 'parent/200', tickets: [] },
    features: [],
    inbox: [],
    decisions: [],
    hive: [],
    answeredAt: null,
    webui: { selected: 'p200', chats: true },
    ...extra,
  };
}

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.dataset = {};
    this.children = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.hidden = false;
    this.open = false;
    this.value = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.style = {
      setProperty(key, value) {
        this[key] = value;
      },
    };
  }

  get firstElementChild() {
    return this.children.find((child) => child instanceof FakeEl) ?? null;
  }

  get textContent() {
    return this.children.map((child) => (child instanceof FakeEl ? child.textContent : String(child))).join('');
  }

  set textContent(text) {
    this.children = text === '' || text === null || text === undefined ? [] : [String(text)];
  }

  setAttribute(name, value) {
    const str = String(value);
    this.attrs.set(name, str);
    if (name === 'value') {
      this.value = str;
    } else if (name === 'hidden') {
      this.hidden = true;
    } else if (name === 'open') {
      this.open = true;
    } else if (name.startsWith('data-')) {
      const key = name.slice(5).replaceAll(/-([a-z])/gu, (_, ch) => ch.toUpperCase());
      this.dataset[key] = str;
    }
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.parentElement = this;
      }
      this.children.push(kid);
    }
  }

  replaceChildren(...kids) {
    this.children = [];
    this.append(...kids);
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }

  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click() {
    for (const fn of this.listeners.get('click') ?? []) {
      fn({ target: this, preventDefault: () => {} });
    }
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
    for (const fn of this.listeners.get('close') ?? []) {
      fn({ target: this });
    }
  }

  querySelector() {
    return null;
  }

  scrollIntoView() {}

  focus() {}
}

async function orbsLoaded() {
  await import('/orbs.js');
  await sleep(0);
}

function walk(root, predicate, found = []) {
  if (!(root instanceof FakeEl)) {
    return found;
  }
  if (predicate(root)) {
    found.push(root);
  }
  for (const child of root.children) {
    walk(child, predicate, found);
  }
  return found;
}

function withFakeDom(t, { eventSources = null } = {}) {
  const prevDoc = globalThis.document;
  const prevES = globalThis.EventSource;
  const prevMedia = globalThis.matchMedia;
  const prevObserver = globalThis.MutationObserver;
  const body = new FakeEl('body');
  globalThis.document = {
    body,
    documentElement: new FakeEl('html'),
    activeElement: null,
    visibilityState: 'hidden',
    addEventListener: () => {},
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
  };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  globalThis.MutationObserver = class {
    observe() {}
  };
  if (eventSources) {
    globalThis.EventSource = class FakeEventSource {
      constructor(url) {
        this.url = url;
        this.listeners = new Map();
        this.closed = false;
        eventSources.push(this);
      }

      addEventListener(type, fn) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }

      emit(type, payload) {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({ data: JSON.stringify(payload) });
        }
      }

      close() {
        this.closed = true;
      }
    };
  }
  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.EventSource = prevES;
    globalThis.matchMedia = prevMedia;
    globalThis.MutationObserver = prevObserver;
  });
  return { body };
}

void test('statusTexts exposes provider displayName and gates usage share on proactiveUsage', async () => {
  const { statusTexts } = await import('./status.mjs');
  const standIn = statusTexts(makeModel(STAND_IN_PROVIDER));
  assert.equal(standIn.provider, 'Stand-in');
  assert.equal(standIn.share, null);

  const claude = statusTexts(makeModel(CLAUDE_PROVIDER));
  assert.equal(claude.provider, 'Claude Code');
  assert.equal(claude.share, 0.42);
});

void test('ticketActions renders the model labels of a second Provider in Retry and Debug while sending canonical tiers', async (t) => {
  const { body } = withFakeDom(t);
  const { ticketActions } = await import('../views/inspector/ticket-actions.mjs');
  const posted = [];
  const post = (route, payload) => {
    posted.push({ route, payload });
    return Promise.resolve(true);
  };
  const ticket = { n: 201, run: 'p200', phase: 'blocked' };
  const el = ticketActions(ticket, { model: makeModel(STAND_IN_PROVIDER), post });

  const buttons = walk(el, (node) => node.tagName === 'BUTTON');
  for (const [tier, label] of [
    ['haiku', 'Flash-Lite'],
    ['sonnet', 'Flash'],
    ['opus', 'Pro'],
  ]) {
    const btn = buttons.find((b) => b.textContent.trim().endsWith(` ${label}`));
    assert.ok(btn, `Retry menu has a button labelled ${label}`);
    btn.click();
    assert.deepEqual(posted.at(-1), {
      route: '/action',
      payload: { key: 'p200', action: 'retry', args: { n: 201, model: tier } },
    });
  }

  const debugBtn = buttons.find((b) => b.textContent.includes('Debug'));
  assert.ok(debugBtn, 'Debug button exists');
  debugBtn.click();
  const selects = walk(body, (node) => node.tagName === 'SELECT');
  const modelSelect = selects.find((sel) => walk(sel, (o) => o.tagName === 'OPTION' && o.value === 'haiku').length > 0);
  assert.ok(modelSelect, 'Debug dialog has model select');
  const options = walk(modelSelect, (o) => o.tagName === 'OPTION' && o.value !== '');
  assert.deepEqual(
    options.map((o) => o.value),
    ['haiku', 'sonnet', 'opus'],
  );
  assert.match(options[0].textContent, /Flash-Lite/u);
  assert.match(options[1].textContent, /Flash/u);
  assert.match(options[2].textContent, /Pro/u);
});

void test('chat model picker shows the model labels of a second Provider with canonical tier values', async (t) => {
  const sources = [];
  withFakeDom(t, { eventSources: sources });
  const { openChat, dismissChat } = await import('../views/inspector/chat.mjs');
  const inspector = new FakeEl('aside');
  const nav = { inspector, post: () => Promise.resolve(true), redraw: () => {} };
  openChat(nav, 200);
  await orbsLoaded();
  t.after(() => {
    dismissChat(inspector);
    for (const src of sources) {
      src.close();
    }
  });
  assert.ok(sources.length > 0, 'chat opened an EventSource');
  sources.at(-1).emit('message', makeModel(STAND_IN_PROVIDER));

  const selects = walk(inspector, (node) => node.tagName === 'SELECT' && node.getAttribute('aria-label') === 'Model');
  assert.equal(selects.length, 1, 'chat has a Model select');
  const options = walk(selects[0], (o) => o.tagName === 'OPTION');
  assert.deepEqual(
    options.map((o) => o.value),
    ['haiku', 'sonnet', 'opus'],
  );
  assert.match(options[0].textContent, /Flash-Lite/u);
  assert.match(options[1].textContent, /Flash/u);
  assert.match(options[2].textContent, /Pro/u);
});

void test('orchestrator chat panel shows a policy-governed note when interactivePermissions is false', async (t) => {
  const sources = [];
  withFakeDom(t, { eventSources: sources });
  const { openChat, dismissChat } = await import('../views/inspector/chat.mjs');
  const inspector = new FakeEl('aside');
  const nav = { inspector, post: () => Promise.resolve(true), redraw: () => {} };
  openChat(nav, 201);
  await orbsLoaded();
  t.after(() => {
    dismissChat(inspector);
    for (const src of sources) {
      src.close();
    }
  });
  assert.ok(sources.length > 0, 'chat opened an EventSource');

  const source = sources.at(-1);
  const note = walk(inspector, (node) => node.getAttribute('class') === 'talk-note')[0];
  assert.ok(note, 'chat panel renders a note element');

  source.emit('message', makeModel(STAND_IN_PROVIDER));
  assert.equal(note.hidden, false, 'policy-governed note is visible for the stand-in');
  assert.match(note.textContent, /policy/iu);

  source.emit('message', makeModel(CLAUDE_PROVIDER));
  assert.equal(note.hidden, true, 'policy-governed note is hidden for Claude');
  assert.doesNotMatch(note.textContent, /policy/iu);
});

void test('icon shows the logo of a Provider that has one, hidden from screen readers', async (t) => {
  withFakeDom(t);
  const { icon } = await import('./dom.mjs');
  for (const id of LOGOS) {
    const el = icon(`provider-${id}`);
    assert.equal(el.tagName, 'IMG', id);
    assert.equal(el.getAttribute('src'), `/v2/shell/logos/${id}.png`);
    assert.equal(el.getAttribute('alt'), '', id);
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
  }
});

void test('icon shows a neutral svg for a Provider with no logo', async (t) => {
  withFakeDom(t);
  const { icon } = await import('./dom.mjs');
  for (const id of ['standin', 'nope', 'constructor', '__proto__']) {
    const el = icon(`provider-${id}`);
    assert.equal(el.tagName, 'SVG', id);
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
    assert.ok(walk(el, (node) => node.tagName === 'PATH').length > 0, `${id} draws a shape`);
  }
});

function lockModel(lockWait) {
  const ticket = {
    n: 201,
    title: 'Ticket 201',
    state: 'running',
    status: 'In progress',
    phase: 'running',
    run: 'p200',
    planned: 'sonnet',
    round: 1,
    step: 'gates',
    stepAt: new Date().toISOString(),
    costUsd: 0,
    tier: null,
    reason: null,
    blockedBy: [],
    openBlockers: [],
    history: [],
    lockWait,
  };
  const model = makeModel(CLAUDE_PROVIDER, {
    run: { key: 'p200', base: 'parent/200', live: true, tickets: [ticket] },
    hive: { agents: [], free: [] },
  });
  model.status.agents = 0;
  return { model, ticket };
}

const waitOf = (name) => ({ name, since: new Date(Date.now() - 4 * 60e3 - 5000).toISOString() });

for (const [name, words] of [
  ['gates', 'waiting in the test queue'],
  ['browser', 'waiting in the browser queue'],
]) {
  void test(`a ticket that waits for the ${name} lock says so on its node and in the status bar`, async (t) => {
    withFakeDom(t);
    const { statusTexts } = await import('./status.mjs');
    const { ticketNode } = await import('../views/feature/node.mjs');
    const { model, ticket } = lockModel(waitOf(name));
    const label = words;
    const { agents } = statusTexts(model);
    assert.ok(agents.includes(label), agents);
    assert.doesNotMatch(agents, /runner testing/u);
    const node = ticketNode(ticket, { feature: { n: 200, tickets: [ticket] }, model, selected: null });
    assert.ok(node.textContent.includes(label), node.textContent);
    assert.match(node.textContent, /4 min/u);
  });
}

void test('a ticket with no lock wait reads as runner testing', async (t) => {
  withFakeDom(t);
  const { statusTexts } = await import('./status.mjs');
  const { ticketNode } = await import('../views/feature/node.mjs');
  const { model, ticket } = lockModel(null);
  assert.match(statusTexts(model).agents, /runner testing #201/u);
  const node = ticketNode(ticket, { feature: { n: 200, tickets: [ticket] }, model, selected: null });
  assert.doesNotMatch(node.textContent, /waiting in|browser queue/u);
});

for (const [who, pid, waits] of [
  ['a live process', process.pid, true],
  ['a dead process', 999_999_999, false],
]) {
  void test(`the view model reads the wait file of ${who}`, async (t) => {
    const { snapshot } = await import('../../model/webui-model.mjs');
    const root = tempDir(t, 'webui-lockwait-');
    const dir = path.join(root, '.claude', 'swarm');
    mkdirSync(path.join(dir, 'lock-wait'), { recursive: true });
    const tickets = { 201: { phase: 'running', rounds: 1, failures: 0, rows: [], findings: [], step: 'gates' } };
    writeFileSync(path.join(dir, 'p200.json'), JSON.stringify({ key: 'p200', base: 'parent/200', tickets }));
    writeFileSync(path.join(dir, 'p200.log'), '10:00 START parent #200 base parent/200 slots 2\n');
    const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' };
    writeFileSync(path.join(dir, 'p200.alive'), JSON.stringify(beat));
    const since = new Date(Date.now() - 60e3).toISOString();
    const wait = { name: 'gates', ticket: 201, by: 'runner', since };
    writeFileSync(path.join(dir, 'lock-wait', `${pid}.json`), JSON.stringify(wait));
    const [ticket] = snapshot(root, new Date()).run.tickets;
    if (waits) {
      assert.equal(ticket.lockWait?.name, 'gates');
      assert.equal(new Date(ticket.lockWait.since).getTime(), new Date(since).getTime());
    } else {
      assert.equal(ticket.lockWait, null);
    }
  });
}
