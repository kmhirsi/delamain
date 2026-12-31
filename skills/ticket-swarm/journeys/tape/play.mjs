#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { shellTokens } from '../../webui/v2/shell/tokens.mjs';
import { listenOn, reply } from '../../webui/server/webui-http.mjs';
import { normalSettings } from '../../webui/pet/pet-providers.mjs';
import { emptyThread, since } from '../../webui/pet/pet-thread.mjs';
import { inPlanning, planFacts } from '../../webui/plan/webui-plan-feed.mjs';
import { planFor } from '../../webui/v2/views/codebase/codebase-layout.mjs';
import {
  EVENTS,
  THREAD,
  THREADS,
  answerFor,
  askOf,
  drawingFor,
  framesOf,
  postFor,
  postsOf,
  streamFor,
} from './frames.mjs';
import { endingOf, withEnding } from './ending.mjs';
import { bodyOf, decodeTape } from './pack.mjs';
import { isPagePath, pageFile } from './page-files.mjs';
import { openRun } from './run-play.mjs';
import { VERSION, keyOf, pathOf, readStore } from './store.mjs';

const HOST = '127.0.0.1';
const MAP = '/codebase';
const GIT_MARK = '/git/mark';
const HOLD_MS = 25_000;
const DEMO = path.join(import.meta.dirname, 'demo');
const DEMO_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/demo/demo.css': ['demo.css', 'text/css; charset=utf-8'],
  '/demo/demo.mjs': ['demo.mjs', 'text/javascript; charset=utf-8'],
  '/demo/film.css': ['film.css', 'text/css; charset=utf-8'],
  '/demo/film.mjs': ['film.mjs', 'text/javascript; charset=utf-8'],
  '/demo/inside.js': ['inside.js', 'text/javascript; charset=utf-8'],
};

const HELP = `play.mjs: serve a tape as the Web UI, with no agent, no GitHub and no network
  play.mjs <file.tape | folder of a raw tape> [--port <n>] [--scene <name>]`;

function quietChat(url) {
  const { pathname, searchParams } = new URL(url, 'http://tape');
  const plan = pathname === THREAD ? searchParams.get('plan') : null;
  return plan
    ? {
        id: `${plan}-${searchParams.get('lens')}`,
        title: '',
        settings: normalSettings(),
        ...since(emptyThread(), -1),
      }
    : null;
}

async function load(file, demo) {
  if (statSync(file).isDirectory()) {
    const raw = await readStore(file);
    return { scenes: framesOf(raw), posts: postsOf(raw), body: raw.body };
  }
  const tape = decodeTape(readFileSync(file));
  if (tape.version !== VERSION) {
    throw new Error(`${file} has version ${tape.version}, and this player reads ${VERSION}.`);
  }
  const played = { ...tape, body: (hash) => bodyOf(tape.bodies[hash]) };
  const ending = demo ? endingOf(file) : null;
  return ending ? withEnding(played, ending) : played;
}

function withPlan(bytes) {
  const snapshot = JSON.parse(bytes.toString('utf8'));
  return JSON.stringify({ ...snapshot, plan: planFor(snapshot, snapshot.plan ?? null) });
}

function plansFrom({ answers }, body) {
  const kept = new Map();
  for (const [url, { status, body: hash }] of Object.entries(answers)) {
    const value = status === 200 && pathOf(url) === '/plan' ? valueOf(body(hash)) : {};
    for (const session of value.sessions ?? [value]) {
      if (Array.isArray(session.decisions) && (kept.get(session.id)?.updatedAt ?? '') <= session.updatedAt) {
        kept.set(session.id, session);
      }
    }
  }
  return kept.size > 0 ? Buffer.from(JSON.stringify([...kept.values()].filter(inPlanning).map(planFacts))) : null;
}

const said = (event, bytes) => `${event === 'message' ? '' : `event: ${event}\n`}data: ${bytes.toString('utf8')}\n\n`;

async function bytesOf(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function valueOf(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return bytes.toString('utf8');
  }
}

function sendAt(res, at) {
  const { body, type } = pageFile('/v2');
  const inside = `<style>.toast[data-tone='red'],.toast:nth-last-child(n+2){display:none}</style><script src="/demo/inside.js" data-at="${at}"></script>`;
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body.toString('utf8').replace('<script', `${inside}<script`));
}

function chaptersOf({ chapters, scenes }) {
  const momentOf = (scene) => scenes.map(({ name, t }) => ({ name, t })).find(({ name }) => name === scene);
  return chapters.map(({ lapse, scene, ...chapter }) => ({
    ...chapter,
    ...(scene && { scene: momentOf(scene) }),
    ...(lapse && {
      moments: scenes.filter(({ name }) => name.startsWith(`${lapse}-`)).map(({ name, t }) => ({ name, t })),
    }),
  }));
}

function sendPage(req, res, pathname) {
  const entry = pageFile(pathname);
  if (!entry) {
    res.writeHead(404).end();
    return;
  }
  const headers = { 'content-type': entry.type, 'cache-control': 'no-cache', etag: entry.etag };
  const same = req.headers['if-none-match'] === entry.etag;
  res.writeHead(same ? 304 : 200, headers).end(same ? undefined : entry.body);
}

export async function startTape(file, { port = 0, scene, demo = false } = {}) {
  const { scenes, posts, body, chapters, away, run: kept } = await load(file, demo);
  if (scenes.length === 0) {
    throw new Error(`${file} has no scene.`);
  }
  const names = scenes.map(({ name }) => name);
  const frameOf = (name) => {
    const found = scenes.find((one) => one.name === name);
    if (!found) {
      throw new Error(`No scene "${name}" on this tape. It has: ${names.join(', ')}.`);
    }
    return found;
  };
  let now = frameOf(scene ?? names[0]);
  if (demo && !chapters) {
    throw new Error(`${file} has no chapters.`);
  }
  const run = kept ? openRun(kept) : null;
  const clients = new Set();
  const held = new Set();
  const sent = [];
  const asked = [];

  const push = ({ res, url }) => {
    const { message, chat, plans } = streamFor(now, url);
    if (message) {
      res.write(said('message', body(message.body)));
    }
    if (chat) {
      res.write(said('chat', body(chat.body)));
      return;
    }
    const planned = plans ? body(plans.body) : plansFrom(now, body);
    if (planned) {
      res.write(said('plans', planned));
    }
  };

  function stream(res, url) {
    const how = streamFor(now, url).message ? 'exact' : 'none';
    asked.push({ method: 'GET', url, how, scene: now.name });
    if (how === 'none') {
      reply(res, 404, { error: `The tape has no model at the scene "${now.name}": ${url}` });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const client = { res, url };
    clients.add(client);
    res.on('close', () => clients.delete(client));
    push(client);
  }

  const maps = new Map();
  const mapAt = (hash) => {
    if (!maps.has(hash)) {
      maps.set(hash, withPlan(body(hash)));
    }
    return maps.get(hash);
  };

  const send = (res, { status, type, body: hash }, { how, map = false }) => {
    res.writeHead(status, { ...(type ? { 'content-type': type } : {}), 'cache-control': 'no-store', 'x-tape': how });
    res.end(map ? mapAt(hash) : body(hash));
  };

  const missing = (res, method, url) =>
    reply(res, 404, {
      error: demo
        ? 'This is a recorded run, so nothing starts or changes here.'
        : `The tape has no answer for ${method} ${pathOf(url)} at the scene "${now.name}".`,
    });

  function holdThread(res, { id, seq }, url) {
    if (seq === undefined || Number(new URL(url, 'http://tape').searchParams.get('since')) !== seq) {
      return false;
    }
    const wait = { wake: null };
    const timer = setTimeout(() => {
      held.delete(wait);
      reply(res, 200, { id, seq, same: true });
    }, HOLD_MS);
    wait.wake = () => {
      clearTimeout(timer);
      held.delete(wait);
      void read(res, askOf(url));
    };
    held.add(wait);
    res.on('close', () => {
      clearTimeout(timer);
      held.delete(wait);
    });
    return true;
  }

  async function read(res, url) {
    const live = now.staged?.has(keyOf(url)) ? null : await run?.answer(url, Date.parse(now.at));
    if (live) {
      asked.push({ method: 'GET', url, how: 'run', scene: now.name });
      reply(res, 200, live);
      return;
    }
    const drawing = drawingFor(scenes, url);
    const { how, answer } = drawing ? { how: 'exact', answer: drawing } : answerFor(now, askOf(url));
    const quiet = how === 'exact' ? null : quietChat(url);
    if (quiet) {
      asked.push({ method: 'GET', url, how: 'empty', scene: now.name });
      if (!holdThread(res, quiet, url)) {
        reply(res, 200, quiet);
      }
      return;
    }
    if (!answer && pathOf(url) === THREADS) {
      asked.push({ method: 'GET', url, how: 'empty', scene: now.name });
      reply(res, 200, { threads: [] });
      return;
    }
    if (!answer && pathOf(url) === GIT_MARK) {
      asked.push({ method: 'GET', url, how: 'empty', scene: now.name });
      reply(res, 200, { ok: true, n: 0, mb: 0 });
      return;
    }
    asked.push({ method: 'GET', url, how, scene: now.name });
    if (!answer) {
      missing(res, 'GET', url);
      return;
    }
    if (pathOf(url) === THREAD && holdThread(res, valueOf(body(answer.body)), url)) {
      return;
    }
    send(res, answer, { how, map: pathOf(url) === MAP && answer.status === 200 });
  }

  async function post(req, res) {
    const { method, url } = req;
    const bytes = await bytesOf(req);
    sent.push({ method, path: pathOf(url), url, body: valueOf(bytes), scene: now.name });
    const answer = method === 'POST' && !demo ? postFor(posts, { url, bytes, body, t: now.t }) : null;
    asked.push({ method, url, how: answer ? 'exact' : 'none', scene: now.name });
    if (!answer) {
      missing(res, method, url);
      return;
    }
    send(res, answer, { how: 'exact' });
    for (const hash of answer.events) {
      for (const client of clients) {
        client.res.write(said('action', body(hash)));
      }
    }
  }

  const goTo = (name, quiet = false) => {
    now = frameOf(name);
    if (!quiet) {
      clients.forEach(push);
      held.forEach(({ wake }) => wake());
    }
    return now.at;
  };

  async function guide(req, res, pathname) {
    if (pathname === '/demo/state') {
      reply(res, 200, { chapters: chaptersOf({ chapters, scenes }), away });
    } else if (pathname === '/demo/scene') {
      const { name, quiet } = valueOf(await bytesOf(req));
      const known = names.includes(name);
      reply(res, known ? 200 : 404, known ? { at: goTo(name, quiet) } : {});
    } else if (pathname === '/v2') {
      sendAt(res, now.at);
    } else {
      const [name, type] = DEMO_FILES[pathname];
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(`${name.endsWith('.css') ? shellTokens() : ''}${readFileSync(path.join(DEMO, name), 'utf8')}`);
    }
  }

  const guided = (pathname) =>
    demo && (['/v2', '/demo/state', '/demo/scene'].includes(pathname) || Object.hasOwn(DEMO_FILES, pathname));

  const server = createServer((req, res) => {
    const pathname = pathOf(req.url);
    if (guided(pathname)) {
      void guide(req, res, pathname);
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      void post(req, res);
    } else if (isPagePath(pathname)) {
      sendPage(req, res, pathname);
    } else if (pathname === EVENTS) {
      stream(res, req.url);
    } else {
      void read(res, req.url);
    }
  });
  await listenOn(server, port, HOST);

  return {
    url: `http://${HOST}:${server.address().port}/`,
    scenes: names,
    scene: () => now.name,
    at: (name = now.name) => frameOf(name).at,
    seek: goTo,
    posted: () => [...sent],
    asked: () => [...asked],
    close: async () => {
      const closed = new Promise((resolve) => {
        server.close(resolve);
      });
      server.closeAllConnections();
      await closed;
      run?.close();
    },
  };
}

export async function playOn(page, tape) {
  const left = [];
  const errors = [];
  const missed = () => tape.asked().filter(({ how }) => how === 'none');
  await page.context().route(
    (url) => url.origin !== new URL(tape.url).origin && /^(?:https?|wss?):$/u.test(url.protocol),
    async (route) => {
      left.push(route.request().url());
      await route.abort();
    },
  );
  page.on('pageerror', (error) => errors.push(error.message));
  const clock = (name) => page.clock.setFixedTime(new Date(tape.at(name)));
  await clock();
  return {
    left,
    errors,
    missed,
    open: async (hash = '') => {
      await page.goto('about:blank');
      await page.goto(`${tape.url}v2#${hash}`);
      await page.waitForSelector('body[data-ready]');
    },
    scene: async (name, { live = false } = {}) => {
      await clock(name);
      tape.seek(name);
      if (!live) {
        await page.reload();
        await page.waitForSelector('body[data-ready]');
      }
    },
  };
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      port: { type: 'string', default: '0' },
      scene: { type: 'string' },
    },
  });
  if (values.help || !positionals[0]) {
    console.log(HELP);
    return;
  }
  const tape = await startTape(positionals[0], { port: Number(values.port), scene: values.scene });
  console.log(`Tape: ${tape.url}v2`);
  console.log(`Scene ${tape.scene()} of ${tape.scenes.join(', ')}. Type the name of a scene to go to it.`);
  process.stdin.on('data', (chunk) => {
    try {
      console.log(tape.seek(chunk.toString('utf8').trim()));
    } catch (error) {
      console.log(error.message);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
