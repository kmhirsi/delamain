#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { listenOn, reply } from '../../webui/server/webui-http.mjs';
import { EVENTS, THREAD, answerFor, askOf, framesOf, postFor, postsOf, streamFor } from './frames.mjs';
import { bodyOf, decodeTape } from './pack.mjs';
import { isPagePath, pageFile } from './page-files.mjs';
import { VERSION, pathOf, readStore } from './store.mjs';

const HOST = '127.0.0.1';
const HOLD_MS = 25_000;

const HELP = `play.mjs: serve a tape as the Web UI, with no agent, no GitHub and no network
  play.mjs <file.tape | folder of a raw tape> [--port <n>] [--scene <name>]`;

async function load(file) {
  if (statSync(file).isDirectory()) {
    const raw = await readStore(file);
    return { scenes: framesOf(raw), posts: postsOf(raw), body: raw.body };
  }
  const tape = decodeTape(readFileSync(file));
  if (tape.version !== VERSION) {
    throw new Error(`${file} has version ${tape.version}, and this player reads ${VERSION}.`);
  }
  return { ...tape, body: (hash) => bodyOf(tape.bodies[hash]) };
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

export async function startTape(file, { port = 0, scene } = {}) {
  const { scenes, posts, body } = await load(file);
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
  const clients = new Set();
  const held = new Set();
  const kept = [];
  const asked = [];

  const push = ({ res, url }) => {
    const { message, chat } = streamFor(now, url);
    if (message) {
      res.write(said('message', body(message.body)));
    }
    if (chat) {
      res.write(said('chat', body(chat.body)));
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

  const send = (res, { status, type, body: hash }, how) => {
    res.writeHead(status, { ...(type ? { 'content-type': type } : {}), 'cache-control': 'no-store', 'x-tape': how });
    res.end(body(hash));
  };

  const missing = (res, method, url) =>
    reply(res, 404, { error: `The tape has no answer for ${method} ${pathOf(url)} at the scene "${now.name}".` });

  function holdThread(res, answer, url) {
    const { id, seq } = valueOf(body(answer.body));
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
      read(res, askOf(url));
    };
    held.add(wait);
    res.on('close', () => {
      clearTimeout(timer);
      held.delete(wait);
    });
    return true;
  }

  function read(res, url) {
    const { how, answer } = answerFor(now, askOf(url));
    asked.push({ method: 'GET', url, how, scene: now.name });
    if (!answer) {
      missing(res, 'GET', url);
      return;
    }
    if (pathOf(url) === THREAD && holdThread(res, answer, url)) {
      return;
    }
    send(res, answer, how);
  }

  async function post(req, res) {
    const { method, url } = req;
    const bytes = await bytesOf(req);
    kept.push({ method, path: pathOf(url), url, body: valueOf(bytes), scene: now.name });
    const answer = method === 'POST' ? postFor(posts, { url, bytes, body, t: now.t }) : null;
    asked.push({ method, url, how: answer ? 'exact' : 'none', scene: now.name });
    if (!answer) {
      missing(res, method, url);
      return;
    }
    send(res, answer, 'exact');
    for (const hash of answer.events) {
      for (const client of clients) {
        client.res.write(said('action', body(hash)));
      }
    }
  }

  const server = createServer((req, res) => {
    const pathname = pathOf(req.url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      void post(req, res);
    } else if (isPagePath(pathname)) {
      sendPage(req, res, pathname);
    } else if (pathname === EVENTS) {
      stream(res, req.url);
    } else {
      read(res, req.url);
    }
  });
  await listenOn(server, port, HOST);

  return {
    url: `http://${HOST}:${server.address().port}/`,
    scenes: names,
    scene: () => now.name,
    at: (name = now.name) => frameOf(name).at,
    seek: (name) => {
      now = frameOf(name);
      clients.forEach(push);
      held.forEach(({ wake }) => wake());
      return now.at;
    },
    posted: () => [...kept],
    asked: () => [...asked],
    close: async () => {
      const closed = new Promise((resolve) => {
        server.close(resolve);
      });
      server.closeAllConnections();
      await closed;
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
