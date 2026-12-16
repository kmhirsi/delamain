// The Web UI server: the page (the `v2/` folder), the orb engine and a Server-Sent Events stream of the view model, on
// 127.0.0.1.
import { mkdirSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { repoOf } from '../../runner/interface-decisions.mjs';
import { fileCache } from '../../runner/interface-files.mjs';
import { dataCache } from '../model/webui-cache.mjs';
import { control, refreshRoute, swarmExec } from './webui-control.mjs';
import { headOf } from '../codebase/webui-codebase.mjs';
import { dataSource } from '../model/webui-git.mjs';
import { importGraph, staticFiles } from './webui-static.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { providerChecks } from '../health/webui-health.mjs';
import { orchestrators } from '../orchestrators/webui-orch.mjs';
import { qualityRecords } from '../health/webui-quality.mjs';
import { readyFor, sourcesOf } from './webui-ready.mjs';
import { ownHost } from './webui-http.mjs';
import { dropTrees } from './webui-tree.mjs';
import { pageRoutes } from './webui-routes.mjs';

const HOST = '127.0.0.1';
const PUSH_MS = 500;
const FOLLOW_MS = 1e3;
const GIT_MS = 5e3;
const FILES = {
  '/': ['v2/shell/index.html', 'text/html; charset=utf-8'],
  '/orbs.js': ['../vendor/thinking-orbs/engine.es.js', 'text/javascript; charset=utf-8'],
  // `v2/shell/marks.mjs` imports `../../../runner/interface-ladder.mjs`, which a browser resolves to `/runner/interface-ladder.mjs`.
  '/runner/interface-ladder.mjs': ['../runner/interface-ladder.mjs', 'text/javascript; charset=utf-8'],
  // It imports `./ladder/ladder.mjs`, which a browser resolves to `/runner/ladder/ladder.mjs`.
  '/runner/ladder/ladder.mjs': ['../runner/ladder/ladder.mjs', 'text/javascript; charset=utf-8'],
  // It imports `../../../update-gh-board/tiers.mjs`, the tier names, which a browser resolves to `/update-gh-board/tiers.mjs`.
  '/update-gh-board/tiers.mjs': ['../../update-gh-board/tiers.mjs', 'text/javascript; charset=utf-8'],
  // `v2/views/agents/pipeline-units.mjs` resolves a unit as the runner does, through `./pipeline/pipeline-shape.mjs`.
  '/runner/pipeline/pipeline-shape.mjs': ['../runner/pipeline/pipeline-shape.mjs', 'text/javascript; charset=utf-8'],
  // `v2/` imports it as `../../server/webui-ready.mjs`: which sources each view needs.
  '/server/webui-ready.mjs': ['server/webui-ready.mjs', 'text/javascript; charset=utf-8'],
  // `v2/views/health/health.mjs` imports it as `../../../server/webui-fix.mjs`: the fix line and skill arguments of a check.
  '/server/webui-fix.mjs': ['server/webui-fix.mjs', 'text/javascript; charset=utf-8'],
  // `v2/` imports these as `agents/webui-stages.mjs`, `inbox/webui-landing.mjs` and `orchestrators/webui-orch-feed-text.mjs`.
  '/agents/webui-stages.mjs': ['agents/webui-stages.mjs', 'text/javascript; charset=utf-8'],
  '/inbox/webui-landing.mjs': ['inbox/webui-landing.mjs', 'text/javascript; charset=utf-8'],
  '/orchestrators/webui-orch-feed-text.mjs': [
    'orchestrators/webui-orch-feed-text.mjs',
    'text/javascript; charset=utf-8',
  ],
  // The UI view and the UI lens import the colour maths and the mockup delta as `../../../plan/<name>.mjs`: the server
  // compares the approved mockups with the same code (`webui-mockup-colours.mjs`).
  '/plan/webui-colour.mjs': ['plan/webui-colour.mjs', 'text/javascript; charset=utf-8'],
  '/plan/webui-ui-delta.mjs': ['plan/webui-ui-delta.mjs', 'text/javascript; charset=utf-8'],
  // `v2/` imports the planned-model rubric as `runner/ladder/rubric.mjs`.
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

/**
 * A clean up removed folders: the cards must show it. The stale items come first, so no read still runs in
 * the repo when the cards change. A health fix changes what the checks find.
 */
async function rereadAfter(cache, event) {
  if (event.action === 'health-fix' && event.done) {
    await cache.recheckHealth();
  } else if (event.action === 'gc' && event.done) {
    await cache.stale.refresh(true);
    await cache.refreshWorktrees();
  }
}

const seenParents = new Map();

/**
 * The message for a page that shows run `key`: the snapshot, and what the page needs besides it. `clock` is the
 * recorded time of a fixture scene; null reads the real clock.
 */
function message({ root, cache, orch, files, clock }, key) {
  const now = clock === null ? new Date() : new Date(clock);
  const closed = new Set(cache.closed.items());
  const lists = {
    worktrees: cache.worktrees() ?? [],
    peers: cache.peers(),
    // Null while unread: no stale item is not the same as an unread list.
    stale: cache.stale.items(),
  };
  const features = { boards: cache.features.items() ?? [], boardsError: cache.features.error() };
  const health = cache.health.items();
  // A recorded scene holds no processes: the pids it records count as running.
  const pidAlive = clock === null ? undefined : () => true;
  const git = { ...lists, ...features, health, closed, branches: cache.branches.items() ?? [], pidAlive };
  const listed = orch.list();
  git.orchestrators = listed;
  // The parent board comes from the previous message for this key; a wrong guess is built again.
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
  // Each view shows once its own sources are read (`webui-ready.mjs`); `ready` waits for all but health.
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
    ...auto,
    ready,
    head: cache.head.items(),
    originError,
    read,
  };
  return { ...model, quality: qualityRecords(root), webui };
}

/** One message text per distinct key among `clients`: `build(key)` runs, and is serialized, once per key. */
export function buildMessages(clients, build) {
  const texts = new Map();
  for (const { key } of clients) {
    if (!texts.has(key)) {
      texts.set(key, JSON.stringify(build(key)));
    }
  }
  return texts;
}

/** The followed chat of `client` as a `chat` event, while the chats are on. */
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

/** A turn that ended sends the queued message: on its exit, and on each look for a process of an older Web UI. */
function turns(orch, { clients, schedule, boards }) {
  return {
    ended: () => {
      orch.drain(boards());
      schedule();
    },
    // A transcript of an interactive session is outside the watched folder, so a followed chat is read again.
    follow: () => {
      orch.drain(boards());
      if ([...clients].some((c) => c.chat)) {
        schedule();
      }
    },
  };
}

/** Sends the output of an action to each open stream. A clean up also reads the cards again. */
const publisher = (clients, cache) => (event) => {
  void rereadAfter(cache, event);
  for (const client of clients) {
    client.res.write(`event: action\ndata: ${JSON.stringify(event)}\n\n`);
  }
};

// Keeps the open event streams and sends each one its model when it changed, at most once per 500 ms.
function streams(root, makeCache, orch, clock = null) {
  const clients = new Set();
  let timer = null;
  let last = 0;
  let cache = null;
  const parents = new Map();
  // The run logs and ask files read once and kept until they change, for the life of the server.
  const files = fileCache();
  const build = (key) => {
    const model = message({ root, cache, orch, files, clock }, key);
    parents.set(key, model.webui.parent);
    return model;
  };
  const send = (client, texts = buildMessages([client], build)) => {
    const text = texts.get(client.key);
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
  const schedule = () => {
    timer ??= setTimeout(flush, Math.max(50, last + PUSH_MS - Date.now()));
  };
  cache = makeCache(schedule);
  const add = (res, key, chat) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const client = { res, key, chat, sent: '', chatSent: '' };
    clients.add(client);
    res.on('close', () => clients.delete(client));
    send(client);
  };
  const publish = publisher(clients, cache);
  const close = () => clearTimeout(timer);
  const boards = () => cache.features.items() ?? [];
  return { add, schedule, ...turns(orch, { clients, schedule, boards }), publish, cache, close };
}

const STATIC = staticFiles(WEBUI);
let preloads = null;

/** The URL a browser asks for a file of the page, or null for a file the server does not serve. */
function urlOf(file) {
  if (file.startsWith(`${V2}${path.sep}`)) {
    return `/v2/${path.relative(V2, file).split(path.sep).join('/')}`;
  }
  const hit = Object.entries(FILES).find(([, [name]]) => path.resolve(WEBUI, name) === file);
  return hit ? hit[0] : null;
}

/** The `modulepreload` links for the module graph of the entry, generated once from the import graph. */
function preloadLinks() {
  preloads ??= importGraph(path.join(V2, 'shell', 'shell.mjs'), (file) => STATIC.get(file)?.body.toString('utf8'))
    .map(urlOf)
    .filter(Boolean)
    .map((url) => `    <link rel="modulepreload" href="${url}" />\n`)
    .join('');
  return preloads;
}

function withPreloads(entry) {
  const html = entry.body
    .toString('utf8')
    .replace('    <script type="module"', `${preloadLinks()}    <script type="module"`);
  const body = Buffer.from(html);
  return { ...entry, body, etag: `${entry.etag.slice(0, -1)}-p"` };
}

function serveFile(req, res, [file, type]) {
  const full = path.resolve(WEBUI, file);
  let entry = STATIC.get(full);
  if (!entry) {
    res.writeHead(404).end();
    return;
  }
  if (path.basename(full) === 'index.html') {
    entry = withPreloads(entry);
  }
  const headers = { 'content-type': type, 'cache-control': 'no-cache', etag: entry.etag };
  if (req.headers['if-none-match']?.split(/\s*,\s*/u).includes(entry.etag)) {
    res.writeHead(304, headers).end();
    return;
  }
  res.writeHead(200, headers);
  res.end(entry.body);
}

/**
 * The `[file, type]` of a path of the page: the page at `/v2` (and `/`), and each file of the `v2/` folder below it. Null
 * for no such file, and for a path that leaves the folder.
 */
function v2File(pathname) {
  const name = /^\/v2(?:\/(?<name>.*))?$/u.exec(pathname);
  if (!name) {
    return null;
  }
  const file = path.resolve(V2, name.groups.name || 'shell/index.html');
  const type = V2_TYPES[path.extname(file)];
  const inside = file.startsWith(`${V2}${path.sep}`);
  return inside && type && statSync(file, { throwIfNoEntry: false })?.isFile() ? [file, type] : null;
}

function serveAsset(req, res, pathname) {
  const found = Object.hasOwn(FILES, pathname) ? FILES[pathname] : v2File(pathname);
  if (found) {
    serveFile(req, res, found);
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
    // The stream holds the runs, the tickets and, with a followed chat, transcript text: only the own address gets it.
    res.writeHead(403).end();
  } else if (url.pathname === '/events') {
    hub.add(res, url.searchParams.get('key') || undefined, url.searchParams.get('chat') || undefined);
  } else {
    serveAsset(req, res, url.pathname);
  }
}

/** Calls `changed` when a file under `.claude/swarm/` changes. Returns the stop function. */
function watchSwarm(root, changed) {
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const watcher = watch(dir, { recursive: true }, changed);
  // A watch error (the folder was removed) must not stop the server: the timer still pushes changes.
  watcher.on('error', () => watcher.close());
  return () => watcher.close();
}

/** The orchestrators with their routes, the event streams and the control API. */
async function parts({ root, exec, spawn, kill, home, quit, journeysGit }) {
  const source = await dataSource(root);
  let hub = null;
  const turnEnded = () => {
    hub.ended();
  };
  const orch = orchestrators({ root, spawn, kill, home, changed: turnEnded, exec: exec ?? swarmExec(root) });
  const clock = (await source.clock?.()) ?? null;
  hub = streams(root, (changed) => dataCache(source, changed, () => headOf(root)), orch, clock);
  const health = () => hub.cache.health.first();
  const start = (parent, model, provider, backup, extra) =>
    orch.act({ action: 'start', parent, model, provider, backup, ...extra });
  // Recorded data has recorded health: there only a named Provider is checked.
  const startChecks = async (parent, asked) => {
    const id = orch.providerOf(parent, asked);
    if (source.providerChecks) {
      return source.providerChecks(id);
    }
    return asked ? providerChecks(root, id) : [];
  };
  const { terminal } = orch;
  const recheck = async () => {
    await hub.cache.recheckHealth();
    return hub.cache.health.items();
  };
  const act = control({ root, exec, publish: hub.publish, health, start, startChecks, recheck, terminal });
  // After a write: the health checks say at once what it changed, such as a saved pipeline that is not committed.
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
      changed: hub.schedule,
      saved,
      runHealth,
      spawn,
      home,
      quit,
      journeysGit,
    }),
  };
}

/**
 * Start the Web UI server for the repo `root`. Port 0 takes a free port.
 * `exec` runs the `swarm.mjs` arguments of an action; the default starts the real command.
 * `spawn` and `kill` run and end the orchestrator processes; `home` holds the Claude Code projects folder.
 * `journeysGit` runs git in the checkout of the app, for the freshness of the journeys (tests).
 * @param {{ root: string, port: number, exec?: import('./webui-control.mjs').Exec,
 *   spawn?: typeof import('node:child_process').spawn, kill?: (pid: number) => void, home?: string,
 *   quit?: () => void, journeysGit?: (...args: string[]) => string }} options
 * @returns {Promise<{ url: string, loaded: () => Promise<void>, close: () => Promise<void> }>}
 */
export async function startServer({ root, port, ...options }) {
  const { hub, act, chat } = await parts({ root, ...options });
  const server = createServer((req, res) => route({ hub, act, chat }, req, res));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, resolve);
  });
  const stopWatch = watchSwarm(root, hub.schedule);
  const { cache } = hub;
  const timed = [cache.stale, cache.closed, cache.branches, cache.features, cache.head];
  const loaded = Promise.all([cache.refreshWorktrees(), ...timed.map((c) => c.refresh(true))]);
  // The health checks are slow: `loaded` does not wait for them.
  void cache.health.refresh(true);
  // Nor for the first fetch: the network may be slow.
  void cache.origin.refresh(true);
  // The tick also shows a runner whose heartbeat grew stale: no file changes then.
  const timer = setInterval(() => {
    void cache.refreshWorktrees();
    for (const c of [...timed, cache.health, cache.origin]) {
      void c.refresh(false);
    }
    hub.schedule();
  }, GIT_MS);
  const follow = setInterval(hub.follow, FOLLOW_MS);
  // Resolves when the reads that the server started have ended, so the folder may be removed after it.
  const close = async () => {
    clearInterval(timer);
    clearInterval(follow);
    hub.close();
    stopWatch();
    server.close();
    server.closeAllConnections();
    await Promise.all([cache.close(), chat.close()]);
    // The trees of other branches go with the server; a tree left by a crash is made again or pruned on its next use.
    await dropTrees(root);
  };
  const done = async () => {
    await loaded;
  };
  return { url: `http://${HOST}:${server.address().port}/`, loaded: done, close };
}
