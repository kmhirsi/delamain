#!/usr/bin/env node
import { createServer, request } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { listenOn, readBody, reply } from '../../webui/server/webui-http.mjs';
import { EVENTS, askOf, looseKey } from './frames.mjs';
import { isPagePath } from './page-files.mjs';
import { keyOf, openStore, pathOf } from './store.mjs';

const HOST = '127.0.0.1';
const OWN = '/__tape/';
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer']);
const BODY_MAX = 128 * 1024 * 1024;
const SWEEP_MS = 60_000;
const SWEEP_LANES = 2;
const EVENT_MS = 15_000;
const NAME = /^[\w][\w.-]{0,80}$/u;

const HELP = `record.mjs: a proxy in front of a running Web UI that keeps a tape of what the page got
  record.mjs --to <url> --out <dir> [--port <n>]   start the recorder, and open its address in the browser
  record.mjs mark <name> --at <url> [--also <path>]...   name the scene of this moment on the tape
  --to <url>       the Web UI, as http://127.0.0.1:4471
  --out <dir>      the folder of the tape; one that has a tape goes on from where it ended
  --port <n>       the port of the recorder (default: a free one)
  --at <url>       the address of the recorder
  --also <path>    read this path too for the scene, as contract?parent=12`;

export function eventParser(take) {
  let text = '';
  const decoder = new TextDecoder();
  return (chunk) => {
    text += decoder.decode(chunk, { stream: true });
    const blocks = text.split('\n\n');
    text = blocks.pop();
    for (const block of blocks) {
      const fields = block.split('\n');
      const data = fields.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /u, ''));
      const event =
        fields
          .find((line) => line.startsWith('event:'))
          ?.slice('event:'.length)
          .trim() ?? 'message';
      if (data.length > 0) {
        take({ event, data: data.join('\n') });
      }
    }
  };
}

function headersOf(raw) {
  const kept = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (!HOP.has(raw[i].toLowerCase())) {
      kept.push(raw[i], raw[i + 1]);
    }
  }
  return kept;
}

function collector() {
  const chunks = [];
  let size = 0;
  return {
    add: (chunk) => {
      size += chunk.length;
      if (size > BODY_MAX) {
        chunks.length = 0;
      } else {
        chunks.push(chunk);
      }
    },
    size: () => size,
    bytes: () => (size > BODY_MAX ? undefined : Buffer.concat(chunks)),
  };
}

export function pathAsked(text) {
  if (/^[A-Za-z]:/u.test(text)) {
    throw new Error(`"${text}" is no path of the Web UI. In Git Bash, leave out the first slash: contract?parent=12`);
  }
  const { pathname, search } = new URL(`/${text.replace(/^\/+/u, '')}`, 'http://tape');
  return `${pathname}${search}`;
}

const typeOf = (response) => response.headers['content-type'] ?? '';
const isStream = (response) => typeOf(response).startsWith('text/event-stream');

export async function startRecorder({ to, dir, port = 0, now = Date.now, fail }) {
  const target = new URL(to);
  const store = await openStore(dir, { now, ...(fail ? { fail } : {}) });
  const seen = new Map();
  const open = new Set();
  let origin = null;
  let marking = Promise.resolve();

  const see = (url, status, type) => {
    if (status < 400 && !type.startsWith('video/')) {
      seen.set(looseKey(askOf(url)), askOf(url));
    }
  };
  for (const line of store.earlier) {
    if (line.method === 'GET' || line.kind === 'event') {
      see(line.url, line.status ?? 200, line.type ?? '');
    }
  }

  function answered({ method, url, status, type, sent, got, since }) {
    const bytes = got.bytes();
    if (status === 304) {
      return;
    }
    if (method === 'GET') {
      see(url, status, type);
    }
    const line = { kind: 'answer', method, url, status, type, ms: store.time() - since };
    store.add(bytes === undefined ? { ...line, tooBig: got.size() } : line, {
      ...(sent?.length > 0 ? { sent } : {}),
      ...(bytes === undefined ? {} : { body: bytes }),
    });
  }

  const evented = (url) => {
    see(url, 200, '');
    return eventParser(({ event, data }) => store.add({ kind: 'event', url, event }, { body: Buffer.from(data) }));
  };

  function forward(req, res) {
    const { method, url } = req;
    const recorded = !isPagePath(pathOf(url));
    const since = store.time();
    const asked = collector();
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !HOP.has(name)));
    if (headers.host === new URL(origin).host) {
      headers.host = target.host;
    }
    if (headers.origin === origin) {
      headers.origin = target.origin;
    }
    if (headers.referer?.startsWith(`${origin}/`)) {
      headers.referer = `${target.origin}${headers.referer.slice(origin.length)}`;
    }
    const onward = request({ host: target.hostname, port: target.port, method, path: url, headers, agent: false });
    const lost = () => {
      onward.destroy();
      res.destroy();
    };
    onward.on('error', lost);
    res.on('close', () => onward.destroy());
    onward.on('response', (response) => {
      res.writeHead(response.statusCode, response.statusMessage, headersOf(response.rawHeaders));
      res.flushHeaders();
      const got = collector();
      const take = isStream(response) ? evented(url) : got.add;
      response.on('data', (chunk) => {
        if (recorded) {
          take(chunk);
        }
      });
      response.on('error', lost);
      response.on('aborted', lost);
      response.on('end', () => {
        if (recorded && response.complete && !isStream(response)) {
          const status = response.statusCode;
          answered({ method, url, status, type: typeOf(response), sent: asked.bytes(), got, since });
        }
      });
      response.pipe(res);
    });
    if (recorded && method !== 'GET' && method !== 'HEAD') {
      req.on('data', asked.add);
    }
    req.pipe(onward);
  }

  const ask = (url, ms, take) =>
    new Promise((resolve) => {
      const since = store.time();
      const reading = request({ host: target.hostname, port: target.port, path: url, agent: false });
      const timer = setTimeout(() => reading.destroy(), ms);
      reading.on('error', () => {});
      reading.on('close', () => {
        clearTimeout(timer);
        resolve(false);
      });
      reading.on('response', (response) => {
        response.on('error', () => {});
        take({
          response,
          since,
          done: () => {
            resolve(true);
            clearTimeout(timer);
            reading.destroy();
          },
        });
      });
      reading.end();
    });

  const readAnswer = (url) =>
    ask(url, SWEEP_MS, ({ response, since, done }) => {
      const got = collector();
      response.on('data', got.add);
      response.on('end', () => {
        if (response.complete) {
          answered({ method: 'GET', url, status: response.statusCode, type: typeOf(response), got, since });
          done();
        }
      });
    });

  const readStream = (url) =>
    ask(url, EVENT_MS, ({ response, done }) => {
      const wanted = new Set(['message']);
      if (new URL(url, origin).searchParams.has('chat')) {
        wanted.add('chat');
      }
      const parse = eventParser(({ event, data }) => {
        if (wanted.delete(event)) {
          store.add({ kind: 'event', url, event }, { body: Buffer.from(data) });
        }
        if (wanted.size === 0 || (event === 'message' && JSON.parse(data).webui?.chats === false)) {
          done();
        }
      });
      response.on('data', parse);
    });

  async function sweep(also) {
    const urls = new Map(seen);
    for (const url of [EVENTS, ...also]) {
      urls.set(looseKey(askOf(url)), askOf(url));
    }
    const queue = [...urls.values()];
    const missed = [];
    const lane = async () => {
      for await (const url of queue.splice(0, 1)) {
        const read = await (pathOf(url) === EVENTS ? readStream(url) : readAnswer(url));
        if (!read) {
          missed.push(keyOf(url));
        }
      }
      if (queue.length > 0) {
        await lane();
      }
    };
    await Promise.all(Array.from({ length: SWEEP_LANES }, lane));
    return { read: urls.size - missed.length, missed };
  }

  function mark(name, { also = [], sweep: again = true } = {}) {
    if (!NAME.test(name ?? '')) {
      return Promise.reject(new Error('The name of a scene has letters, digits, "-", "_" and ".".'));
    }
    const next = marking.then(async () => {
      const swept = again ? await sweep(also.map(pathAsked)) : { read: 0, missed: [] };
      const t = store.add({ kind: 'mark', name });
      await store.flush();
      return { name, t, at: new Date(store.began + t).toISOString(), ...swept, lost: store.failures() };
    });
    marking = next.catch(() => {});
    return next;
  }

  async function own(req, res) {
    const strange = req.headers.origin !== undefined && req.headers.origin !== origin;
    if (req.method !== 'POST' || pathOf(req.url) !== `${OWN}mark` || strange) {
      reply(res, 404, { error: 'The recorder answers POST /__tape/mark.' });
      return;
    }
    try {
      const { name, also = [], sweep: again = true } = (await readBody(req)) ?? {};
      reply(res, 200, await mark(name, { also, sweep: again }));
    } catch (error) {
      reply(res, error.status ?? 400, { error: error.message });
    }
  }

  const server = createServer((req, res) => {
    if (req.url.startsWith(OWN)) {
      void own(req, res);
      return;
    }
    forward(req, res);
  });
  server.requestTimeout = 0;
  server.on('connection', (socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
  });
  await listenOn(server, port, HOST);
  origin = `http://${HOST}:${server.address().port}`;
  return {
    url: `${origin}/`,
    dir,
    mark,
    flush: store.flush,
    failures: store.failures,
    close: async () => {
      await marking;
      const closed = new Promise((resolve) => {
        server.close(resolve);
      });
      for (const socket of open) {
        socket.destroy();
      }
      await closed;
      await store.flush();
    },
  };
}

export async function markAt(url, name, also = []) {
  const response = await fetch(new URL(`${OWN}mark`, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, also }),
  });
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(answer.error);
  }
  return answer;
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      to: { type: 'string' },
      out: { type: 'string' },
      port: { type: 'string', default: '0' },
      at: { type: 'string' },
      also: { type: 'string', multiple: true, default: [] },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (positionals[0] === 'mark') {
    if (!values.at || !positionals[1]) {
      throw new Error(HELP);
    }
    const done = await markAt(values.at, positionals[1], values.also);
    console.log(`Scene ${done.name} at ${done.at}: ${done.read} answers read again.`);
    for (const url of done.missed) {
      console.log(`  NOT READ: ${url}`);
    }
    if (done.lost > 0) {
      console.log(`  THE TAPE MISSED ${done.lost} LINES: look at the output of the recorder.`);
    }
    return;
  }
  if (!values.to || !values.out) {
    throw new Error(HELP);
  }
  const recorder = await startRecorder({ to: values.to, dir: path.resolve(values.out), port: Number(values.port) });
  console.log(`Recorder: ${recorder.url}`);
  console.log(`Tape: ${recorder.dir}`);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => void recorder.close().then(() => process.exit(0)));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
