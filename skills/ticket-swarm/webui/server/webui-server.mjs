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
import { placesStatus } from '../codebase/webui-places-status.mjs';
import { dataSource } from '../model/webui-git.mjs';
import { importGraph, staticFiles } from './webui-static.mjs';
import { planFeed } from '../plan/webui-plan-feed.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { providerChecks, startGate } from '../health/webui-health.mjs';
import { orchestrators } from '../orchestrators/webui-orch.mjs';
import { qualityRecords } from '../health/webui-quality.mjs';
import { readyFor, sourcesOf } from './webui-ready.mjs';
import { BAD_ADDRESS, addressOfPage, listenOn, reply } from './webui-http.mjs';
import { bindTrust, isRemote, localPage, makeTrust, remoteRefusal } from './webui-trust.mjs';
import { REMOTE_OFF, remoteRoutes } from './webui-remote-routes.mjs';
import { dropTrees, sweepTrees } from './webui-tree.mjs';
import { pageRoutes } from './webui-routes.mjs';
import { briefOf } from '../setup/setup-routes.mjs';
import { repairOffer } from '../setup/setup-state.mjs';
import { chatsWaiting } from '../pet/pet-routes.mjs';
import { terminalRoutes, vendorFiles } from '../terminal/terminal-routes.mjs';

const HOST = '127.0.0.1';
const PUSH_MS = 500;
const FOLLOW_MS = 1e3;
export const BEAT_MS = 15e3;
const GIT_MS = 5e3;
const MONACO_TYPES = { mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', ttf: 'font/ttf' };
const MONACO = [
  'monaco.mjs',
  'monaco.css',
  'codicon.ttf',
  ...['editor', 'css', 'html', 'json'].map((name) => `${name}.worker.mjs`),
];
const FILES = {
  ...Object.fromEntries(
    MONACO.map((name) => [
      `/vendor/monaco/${name}`,
      [`../../../docs/vendor/monaco/${name}`, MONACO_TYPES[name.split('.').at(-1)]],
    ]),
  ),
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
  '/plan/plan-name.mjs': ['plan/plan-name.mjs', 'text/javascript; charset=utf-8'],
  '/plan/plan-answer.mjs': ['plan/plan-answer.mjs', 'text/javascript; charset=utf-8'],
  '/plan/plan-stations.mjs': ['plan/plan-stations.mjs', 'text/javascript; charset=utf-8'],
  '/runner/ladder/rubric.mjs': ['../runner/ladder/rubric.mjs', 'text/javascript; charset=utf-8'],
  ...vendorFiles(),
};
const WEBUI = path.resolve(import.meta.dirname, '..');
const V2 = path.join(WEBUI, 'v2');
const V2_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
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

function message({ root, cache, orch, files, filesIn, clock, home, remote }, key) {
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
    return {
      b,
      model: snapshot(root, now, { key, ...git, cache: files, filesIn, ...(b?.data ? { board: b.data } : {}) }),
    };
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
    setup: home === root ? null : briefOf(root, health),
    repair: home === root ? null : repairOffer(root, health),
    remote,
  };
  return { ...model, inbox: [...chatsWaiting(root), ...(model.inbox ?? [])], quality: qualityRecords(root), webui };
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

export function pushTo(clients, { build, send }) {
  try {
    const texts = buildMessages(clients, build);
    for (const client of clients) {
      send(client, texts);
    }
  } catch (error) {
    console.error(`The page was not updated this time: ${error.message}`);
  }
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

function sendPlans(plans, client) {
  if (client.chat) {
    return;
  }
  const text = plans.text();
  if (text !== client.plansSent) {
    client.plansSent = text;
    client.res.write(`event: plans\ndata: ${text}\n\n`);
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

const addressOf = (req) =>
  isRemote(req)
    ? String(req.headers['x-forwarded-for'] ?? '')
        .split(',')
        .at(-1)
        .trim()
    : null;

async function remoteSide(switcher, source) {
  let recorded = null;
  const reload = async () => {
    if (!switcher) {
      recorded = (await source.remote?.()) ?? null;
    }
  };
  const state = (addresses) => {
    if (!switcher) {
      return recorded ?? REMOTE_OFF;
    }
    const found = switcher.state();
    return { ...found, devices: found.on ? switcher.devices(addresses) : [] };
  };
  await reload();
  return { reload, state };
}

function streams(root, makeCache, orch, { clock, side, home }) {
  const clients = new Set();
  let timer = null;
  let last = 0;
  let cache = null;
  let closed = false;
  const parents = new Map();
  const files = fileCache();
  const remoteState = () => side.state([...clients].map((c) => c.from).filter((from) => from !== null));
  const build = (key) => {
    const { on, state, devices = [], machine = null, error = null } = remoteState();
    const remote = { on, state, devices, machine, error };
    const model = message({ root, cache, orch, files, filesIn: status.filesIn, clock, home, remote }, key);
    parents.set(key, model.webui.parent);
    return model;
  };
  const built = new Map();
  const send = (client, texts = buildMessages([client], build)) => {
    sendPlans(plans, client);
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
    pushTo(clients, { build, send });
  };
  const tick = () => {
    if (closed) {
      return;
    }
    timer ??= setTimeout(flush, Math.max(50, last + PUSH_MS - Date.now()));
  };
  const schedule = () => {
    built.clear();
    tick();
  };
  cache = makeCache(schedule);
  const status = placesStatus({ changed: schedule });
  const plans = planFeed({ root, home, changed: schedule });
  const add = (res, { key, chat, from }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.flushHeaders();
    const client = { res, key, chat, from, sent: '', chatSent: '', plansSent: '' };
    clients.add(client);
    res.on('close', () => {
      clients.delete(client);
      if (from !== null) {
        schedule();
      }
    });
    if (from !== null) {
      schedule();
    }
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
        plans.text();
        built.set(undefined, JSON.stringify(build(undefined)));
      } catch {}
    }
  };
  const beat = () => {
    for (const { res } of clients) {
      res.write('event: beat\ndata: {}\n\n');
    }
  };
  const publish = publisher(clients, cache);
  const close = () => {
    closed = true;
    clearTimeout(timer);
    plans.close();
    return status.close();
  };
  const boards = () => cache.features.items() ?? [];
  const followed = turns(orch, { clients, schedule, boards });
  return { add, warm, schedule, planned: plans.touch, tick, beat, ...followed, publish, cache, close, remoteState };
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

export function serveAsset(req, res, url) {
  const { version, pathname } = /^(?:\/@(?<version>[0-9a-f]{12}))?(?<pathname>\/.*)$/u.exec(url).groups;
  const found = Object.hasOwn(FILES, pathname) ? FILES[pathname] : v2File(pathname);
  if (found) {
    serveFile(req, res, [...found.slice(0, 2), version]);
  } else {
    res.writeHead(404).end();
  }
}

function route({ hub, act, chat, remote, trust, terminal }, req, res) {
  bindTrust(req, makeTrust({ port: req.socket.localPort, remote: trust }));
  const page = localPage(req);
  if (page) {
    res.writeHead(302, { location: page }).end();
    return;
  }
  const refusal = remoteRefusal(req);
  if (refusal) {
    reply(res, 403, { error: refusal });
    return;
  }
  const url = addressOfPage(req);
  if (url === null) {
    reply(res, 400, { error: BAD_ADDRESS });
    return;
  }
  if (terminal().http({ req, res, url }) || chat(req, res, url)) {
    return;
  }
  if (url.pathname === '/remote' && req.method === 'GET') {
    void remote.read({ req, res, url });
    return;
  }
  if ((url.pathname === '/remote' || url.pathname === '/remote/awake') && req.method === 'POST') {
    void remote.post(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/action') {
    void act(req, res);
  } else if (req.method === 'POST' && url.pathname === '/refresh') {
    void refreshRoute({ req, res }, hub.cache);
  } else if (req.method !== 'GET') {
    res.writeHead(405).end();
  } else if (url.pathname === '/events') {
    hub.add(res, {
      key: url.searchParams.get('key') || undefined,
      chat: url.searchParams.get('chat') || undefined,
      from: addressOf(req),
    });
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

function remoteApi(switcher, side, hub) {
  const state = async () => {
    await Promise.all([side.reload(), switcher?.look?.()]);
    return hub.remoteState();
  };
  const turn = async (on) => {
    const turned = switcher.turn(on);
    hub.schedule();
    await turned;
    hub.schedule();
  };
  const keep = (awake) => {
    switcher.keep(awake);
    hub.schedule();
  };
  return remoteRoutes({ control: switcher ? { state, turn, keep } : { state } });
}

function remoteBeat(switcher, side, hub) {
  let shown = JSON.stringify(hub.remoteState());
  return async () => {
    try {
      await switcher?.tick();
      await side.reload();
      const next = JSON.stringify(hub.remoteState());
      if (next !== shown) {
        shown = next;
        hub.schedule();
      }
    } catch (error) {
      console.error(error.message);
    }
  };
}

async function parts(options) {
  const { root, exec, spawn, kill, home, quit, journeysGit, journeysOwn, privateRun, publishing, remote } = options;
  const source = await dataSource(root);
  let hub = null;
  const turnEnded = () => {
    hub.ended();
  };
  const orch = orchestrators({ root, spawn, kill, home, changed: turnEnded, exec: exec ?? swarmExec(root) });
  const clock = (await source.clock?.()) ?? null;
  const side = await remoteSide(remote, source);
  hub = streams(root, (changed) => dataCache(source, changed, () => headOf(root)), orch, { clock, side, home });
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
  const saved = async (only) => {
    try {
      await hub.cache.recheckHealth(only);
    } catch (error) {
      console.error(error.message);
    }
  };
  const runHealth = async (provider, check) => hub.cache.runHealth(provider, check);
  return {
    hub,
    act,
    remote: remoteApi(remote, side, hub),
    beat: remoteBeat(remote, side, hub),
    chat: pageRoutes({
      root,
      exec,
      orch,
      health,
      healthNow: () => hub.cache.health.items(),
      startChecks,
      changed: hub.schedule,
      planned: hub.planned,
      edited: () => void hub.cache.head.refresh(true),
      saved,
      runHealth,
      spawn,
      home,
      reach: remote?.reach,
      quit,
      journeysGit,
      journeysOwn,
      privateRun,
      publishing,
      boards: () => hub.cache.features.items() ?? [],
    }),
  };
}

export async function startServer({ root, port, remote, remoteTrust = () => null, ...options }) {
  ignoreOwnFiles(root);
  guardEnv(root);
  const { beat, ...routed } = await parts({ root, remote, ...options });
  const { hub, chat } = routed;
  const trust = remote ? () => remote.trust() : remoteTrust;
  let terminal = null;
  const server = createServer((req, res) => route({ ...routed, trust, terminal: () => terminal }, req, res));
  await listenOn(server, port, HOST);
  terminal = terminalRoutes({
    root,
    home: options.home ?? root,
    port: server.address().port,
    trust,
    ...options.terminal,
  });
  server.on('upgrade', terminal.upgrade);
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
    void beat();
  }, GIT_MS);
  const joined = new Promise((resolve) => {
    setImmediate(() => resolve(beat()));
  });
  const follow = setInterval(hub.follow, FOLLOW_MS);
  const pulse = setInterval(hub.beat, BEAT_MS);
  const close = async () => {
    clearInterval(timer);
    clearInterval(follow);
    clearInterval(pulse);
    const read = hub.close();
    const ended = terminal.close();
    stopWatch();
    server.close();
    server.closeAllConnections();
    await Promise.all([cache.close(), chat.close(), swept, remote?.close(), ended, read]);
    await dropTrees(root);
  };
  void loaded.then(() => setImmediate(hub.warm));
  const done = async () => {
    await Promise.all([loaded, joined]);
  };
  const url = `http://${HOST}:${server.address().port}/`;
  const pairUrl = () => `${url}v2/views/terminal/pair.html#${terminal.link()}`;
  return { url, pairUrl, loaded: done, close };
}
