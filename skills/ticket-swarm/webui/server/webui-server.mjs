import { mkdirSync, readFileSync, readdirSync, statSync, watch } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { repoOf } from '../../runner/interface-decisions.mjs';
import { fileCache, ignoreOwnFiles } from '../../runner/interface-files.mjs';
import { guardEnv } from '../../private/guards.mjs';
import { machinesBrief } from '../machines/webui-machines.mjs';
import { chooseSetup, privateBrief } from './webui-private.mjs';
import { dataCache } from '../model/webui-cache.mjs';
import { control, refreshRoute, swarmExec } from './webui-control.mjs';
import { headOf } from '../codebase/webui-codebase.mjs';
import { dataSource } from '../model/webui-git.mjs';
import { importGraph, staticFiles } from './webui-static.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { providerChecks, startGate } from '../health/webui-health.mjs';
import { orchestrators } from '../orchestrators/webui-orch.mjs';
import { qualityRecords } from '../health/webui-quality.mjs';
import { readyFor, sourcesOf } from './webui-ready.mjs';
import { listenOn, ownHost } from './webui-http.mjs';
import { dropTrees, sweepTrees } from './webui-tree.mjs';
import { pageRoutes } from './webui-routes.mjs';

const HOST = '127.0.0.1';
const PUSH_MS = 500;
const FOLLOW_MS = 1e3;
const GIT_MS = 5e3;
const FILES = {
  '/': ['v2/shell/index.html', 'text/html; charset=utf-8'],
  '/runner/interface-ladder.mjs': ['../runner/interface-ladder.mjs', 'text/javascript; charset=utf-8'],
  '/runner/ladder/ladder.mjs': ['../runner/ladder/ladder.mjs', 'text/javascript; charset=utf-8'],
  '/update-gh-board/tiers.mjs': ['../../update-gh-board/tiers.mjs', 'text/javascript; charset=utf-8'],
  '/runner/pipeline/pipeline-shape.mjs': ['../runner/pipeline/pipeline-shape.mjs', 'text/javascript; charset=utf-8'],
  '/server/webui-ready.mjs': ['server/webui-ready.mjs', 'text/javascript; charset=utf-8'],
  '/server/webui-fix.mjs': ['server/webui-fix.mjs', 'text/javascript; charset=utf-8'],
  '/agents/webui-stages.mjs': ['agents/webui-stages.mjs', 'text/javascript; charset=utf-8'],
  '/inbox/webui-landing.mjs': ['inbox/webui-landing.mjs', 'text/javascript; charset=utf-8'],
  '/orchestrators/webui-orch-feed-text.mjs': [
    'orchestrators/webui-orch-feed-text.mjs',
    'text/javascript; charset=utf-8',
  ],
  '/plan/webui-colour.mjs': ['plan/webui-colour.mjs', 'text/javascript; charset=utf-8'],
  '/plan/webui-ui-delta.mjs': ['plan/webui-ui-delta.mjs', 'text/javascript; charset=utf-8'],
  '/plan/plan-tiles.mjs': ['plan/plan-tiles.mjs', 'text/javascript; charset=utf-8'],
  '/runner/ladder/rubric.mjs': ['../runner/ladder/rubric.mjs', 'text/javascript; charset=utf-8'],
};
const WEBUI = path.resolve(import.meta.dirname, '..');
const V2 = path.join(WEBUI, 'v2');
const V2_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const parentOf = (base) => Number(/^parent\/(?<n>\d+)$/u.exec(base ?? '')?.groups.n) || null;

const selves = new Map();

export function selfOf(root) {
  if (!selves.has(root)) {
    try {
      selves.set(root, JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name === '@kmhirsi/delamain');
    } catch {
      selves.set(root, false);
    }
  }
  return selves.get(root);
}

async function rereadAfter(cache, event) {
  if (event.action === 'health-fix' && event.done) {
    await cache.recheckHealth();
  } else if (event.action === 'gc' && event.done) {
    await cache.stale.refresh(true);
    await cache.refreshWorktrees();
  } else if (event.action === 'human' && event.done) {
    await Promise.all([cache.closed.refresh(true), cache.features.refresh(true)]);
  }
}

const seenParents = new Map();

function message({ root, cache, orch, files, clock, home }, key) {
  const now = clock === null ? new Date() : new Date(clock);
  const closed = new Set(cache.closed.items());
  const lists = {
    worktrees: cache.worktrees() ?? [],
    peers: cache.peers(),
    stale: cache.stale.items(),
  };
  const features = { boards: cache.features.items() ?? [], boardsError: cache.features.error() };
  const health = cache.health.items();
  const pidAlive = clock === null ? undefined : () => true;
  const git = { ...lists, ...features, health, closed, branches: cache.branches.items() ?? [], pidAlive };
  const listed = orch.list();
  git.orchestrators = listed;
  const guess = seenParents.get(key) ?? null;
  const build = (n) => {
    const b = n === null ? null : cache.board(n);
    return { b, model: snapshot(root, now, { key, ...git, cache: files, ...(b?.data ? { board: b.data } : {}) }) };
  };
  let { b: board, model } = build(guess);
  const pick = (m) => {
    const sel = key ?? m.runs[0]?.key ?? null;
    return { selected: sel, parent: parentOf(m.runs.find((r) => r.key === sel)?.base) };
  };
  let { selected, parent } = pick(model);
  if (parent !== guess) {
    ({ b: board, model } = build(parent));
  }
  seenParents.set(key, parent);
  const read = { ...cache.readState(), sources: sourcesOf(cache, parent, board) };
  const ready = readyFor(null, read);
  const auto = {
    chats: orch.chats(),
    permissionMode: orch.permissionMode(),
    autoMerge: orch.autoMerge(),
    demonstrator: orch.demonstrator(),
    orchestrators: listed,
  };
  const dir = path.join(root, '.claude', 'swarm');
  const originError = cache.origin.error();
  const webui = {
    selected,
    parent,
    root,
    repo: repoOf(dir),
    self: selfOf(root),
    ...auto,
    ready,
    head: cache.head.items(),
    originError,
    read,
    private: privateBrief(root),
    machines: machinesBrief({ root, home }),
    choose: chooseSetup(root),
  };
  return { ...model, quality: qualityRecords(root), webui };
}

export function buildMessages(clients, build) {
  const texts = new Map();
  for (const { key } of clients) {
    if (!texts.has(key)) {
      texts.set(key, JSON.stringify(build(key)));
    }
  }
  return texts;
}

function sendChat(orch, client) {
  if (!client.chat || !orch.chats()) {
    client.chatSent = '';
    return;
  }
  const text = JSON.stringify(orch.chat(client.chat));
  if (text !== client.chatSent) {
    client.chatSent = text;
    client.res.write(`event: chat\ndata: ${text}\n\n`);
  }
}

function turns(orch, { clients, schedule, boards }) {
  return {
    ended: () => {
      orch.drain(boards());
      schedule();
    },
    follow: () => {
      orch.drain(boards());
      if ([...clients].some((c) => c.chat)) {
        schedule();
      }
    },
  };
}

const publisher = (clients, cache) => (event) => {
  void rereadAfter(cache, event);
  for (const client of clients) {
    client.res.write(`event: action\ndata: ${JSON.stringify(event)}\n\n`);
  }
};

function streams({ root, makeCache, orch, clock = null, home }) {
  const clients = new Set();
  let timer = null;
  let last = 0;
  let cache = null;
  const parents = new Map();
  const files = fileCache();
  const build = (key) => {
    const model = message({ root, cache, orch, files, clock, home }, key);
    parents.set(key, model.webui.parent);
    return model;
  };
  const built = new Map();
  const send = (client, texts = buildMessages([client], build)) => {
    const text = texts.get(client.key);
    built.set(client.key, text);
    if (text !== client.sent) {
      client.sent = text;
      client.res.write(`data: ${text}\n\n`);
    }
    sendChat(orch, client);
    const parent = parents.get(client.key) ?? null;
    if (parent !== null) {
      void cache.refreshBoard(parent, false);
    }
  };
  const flush = () => {
    timer = null;
    last = Date.now();
    const texts = buildMessages(clients, build);
    for (const client of clients) {
      send(client, texts);
    }
  };
  const tick = () => {
    timer ??= setTimeout(flush, Math.max(50, last + PUSH_MS - Date.now()));
  };
  const schedule = () => {
    built.clear();
    tick();
  };
  cache = makeCache(schedule);
  const add = (res, key, chat) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const client = { res, key, chat, sent: '', chatSent: '' };
    clients.add(client);
    res.on('close', () => clients.delete(client));
    if (built.has(key)) {
      send(client, built);
      tick();
    } else {
      send(client);
    }
  };
  const warm = () => {
    if (!built.has(undefined)) {
      try {
        built.set(undefined, JSON.stringify(build(undefined)));
      } catch {}
    }
  };
  const publish = publisher(clients, cache);
  const close = () => clearTimeout(timer);
  const boards = () => cache.features.items() ?? [];
  return { add, warm, schedule, tick, ...turns(orch, { clients, schedule, boards }), publish, cache, close };
}

const STATIC = staticFiles(WEBUI);
let preloads = null;

function urlOf(file) {
  if (file.startsWith(`${V2}${path.sep}`)) {
    return `/v2/${path.relative(V2, file).split(path.sep).join('/')}`;
  }
  const hit = Object.entries(FILES).find(([, [name]]) => path.resolve(WEBUI, name) === file);
  return hit ? hit[0] : null;
}

function preloadLinks() {
  preloads ??= importGraph(path.join(V2, 'shell', 'shell.mjs'), (file) => STATIC.get(file)?.body.toString('utf8'))
    .map(urlOf)
    .filter(Boolean)
    .map((url) => `    <link rel="modulepreload" href="${url}" />\n`)
    .join('');
  return preloads;
}

const FOREVER = 'public, max-age=31536000, immutable';

export function v2Version(dir = V2) {
  const hash = createHash('sha256');
  const shared = Object.values(FILES).map(([name]) => path.resolve(WEBUI, name));
  const own = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  for (const file of [...own, ...shared]) {
    const stat = statSync(file, { throwIfNoEntry: false });
    hash.update(`${file}:${stat?.mtimeMs}:${stat?.size}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}

export function versioned(html, version) {
  return html.replaceAll(/(?<=(?:href|src)=")\/(?!\/)/gu, `/@${version}/`);
}

function withPreloads(entry) {
  const version = v2Version();
  const html = entry.body
    .toString('utf8')
    .replace('    <script type="module"', `${preloadLinks()}    <script type="module"`);
  const body = Buffer.from(versioned(html, version));
  return { ...entry, body, etag: `${entry.etag.slice(0, -1)}-${version}"` };
}

function serveFile(req, res, [file, type, version]) {
  const full = path.resolve(WEBUI, file);
  let entry = STATIC.get(full);
  if (!entry) {
    res.writeHead(404).end();
    return;
  }
  if (path.basename(full) === 'index.html') {
    entry = withPreloads(entry);
  }
  const headers = { 'content-type': type, 'cache-control': version ? FOREVER : 'no-cache', etag: entry.etag };
  if (req.headers['if-none-match']?.split(/\s*,\s*/u).includes(entry.etag)) {
    res.writeHead(304, headers).end();
    return;
  }
  res.writeHead(200, headers);
  res.end(entry.body);
}

function v2File(pathname) {
  const name = /^\/v2(?:\/(?<name>.*))?$/u.exec(pathname);
  if (!name) {
    return null;
  }
  const file = path.resolve(V2, name.groups.name || 'shell/index.html');
  const type = V2_TYPES[path.extname(file)];
  const inside = file.startsWith(`${V2}${path.sep}`);
  const found = inside && type && statSync(file, { throwIfNoEntry: false })?.isFile();
  return found ? [file, type] : null;
}

function serveAsset(req, res, url) {
  const { version, pathname } = /^(?:\/@(?<version>[0-9a-f]{12}))?(?<pathname>\/.*)$/u.exec(url).groups;
  const found = Object.hasOwn(FILES, pathname) ? FILES[pathname] : v2File(pathname);
  if (found) {
    serveFile(req, res, [...found.slice(0, 2), version]);
  } else {
    res.writeHead(404).end();
  }
}

function route({ hub, act, chat }, req, res) {
  const url = new URL(req.url, `http://${HOST}`);
  if (chat(req, res, url)) {
    return;
  }
  const origin = `http://${HOST}:${req.socket.localPort}`;
  if (req.method === 'POST' && url.pathname === '/action') {
    void act(req, res, origin);
  } else if (req.method === 'POST' && url.pathname === '/refresh') {
    void refreshRoute({ req, res, origin }, hub.cache);
  } else if (req.method !== 'GET') {
    res.writeHead(405).end();
  } else if (url.pathname === '/events' && !ownHost(req)) {
    res.writeHead(403).end();
  } else if (url.pathname === '/events') {
    hub.add(res, url.searchParams.get('key') || undefined, url.searchParams.get('chat') || undefined);
  } else {
    serveAsset(req, res, url.pathname);
  }
}

function watchSwarm(root, changed) {
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const watcher = watch(dir, { recursive: true }, changed);
  watcher.on('error', () => watcher.close());
  return () => watcher.close();
}

async function parts({ root, exec, spawn, kill, home, quit, journeysGit, journeysOwn, privateRun, publishing }) {
  const source = await dataSource(root);
  let hub = null;
  const turnEnded = () => {
    hub.ended();
  };
  const orch = orchestrators({ root, spawn, kill, home, changed: turnEnded, exec: exec ?? swarmExec(root) });
  const clock = (await source.clock?.()) ?? null;
  const makeCache = (changed) => dataCache(source, changed, () => headOf(root));
  hub = streams({ root, makeCache, orch, clock, home });
  const health = () => hub.cache.health.first();
  const start = (parent, model, provider, backup, extra) =>
    orch.act({ action: 'start', parent, model, provider, backup, ...extra });
  const harnessChecks = async (parent, asked) => {
    const id = orch.providerOf(parent, asked);
    if (source.providerChecks) {
      return source.providerChecks(id);
    }
    return asked ? providerChecks(root, id) : [];
  };
  const gateChecks = async (parent) => (source.startGate ? source.startGate(parent) : startGate(root, parent));
  const startChecks = async (parent, asked) => {
    const [own, gate] = await Promise.all([harnessChecks(parent, asked), gateChecks(parent)]);
    return [...own, ...gate];
  };
  const { terminal } = orch;
  const recheck = async () => {
    await hub.cache.recheckHealth();
    return hub.cache.health.items();
  };
  const act = control({ root, exec, publish: hub.publish, health, start, startChecks, recheck, terminal });
  const saved = async () => {
    try {
      await hub.cache.recheckHealth();
    } catch (error) {
      console.error(error.message);
    }
  };
  const runHealth = async (provider, check) => hub.cache.runHealth(provider, check);
  return {
    hub,
    act,
    chat: pageRoutes({
      root,
      exec,
      orch,
      health,
      startChecks,
      changed: hub.schedule,
      edited: () => void hub.cache.head.refresh(true),
      saved,
      runHealth,
      spawn,
      home,
      quit,
      journeysGit,
      journeysOwn,
      privateRun,
      publishing,
      boards: () => hub.cache.features.items() ?? [],
    }),
  };
}

export async function startServer({ root, port, ...options }) {
  ignoreOwnFiles(root);
  guardEnv(root);
  const { hub, act, chat } = await parts({ root, ...options });
  const server = createServer((req, res) => route({ hub, act, chat }, req, res));
  await listenOn(server, port, HOST);
  const stopWatch = watchSwarm(root, hub.schedule);
  const { cache } = hub;
  const timed = [cache.stale, cache.closed, cache.branches, cache.features, cache.head];
  const swept = sweepTrees(root).catch(() => {});
  const loaded = Promise.all([cache.refreshWorktrees(), ...timed.map((c) => c.refresh(true))]);
  void cache.health.refresh(true);
  void cache.origin.refresh(true);
  const timer = setInterval(() => {
    void cache.refreshWorktrees();
    for (const c of [...timed, cache.health, cache.origin]) {
      void c.refresh(false);
    }
    hub.tick();
  }, GIT_MS);
  const follow = setInterval(hub.follow, FOLLOW_MS);
  const close = async () => {
    clearInterval(timer);
    clearInterval(follow);
    hub.close();
    stopWatch();
    server.close();
    server.closeAllConnections();
    await Promise.all([cache.close(), chat.close(), swept]);
    await dropTrees(root);
  };
  void loaded.then(() => setImmediate(hub.warm));
  const done = async () => {
    await loaded;
  };
  return { url: `http://${HOST}:${server.address().port}/`, loaded: done, close };
}
