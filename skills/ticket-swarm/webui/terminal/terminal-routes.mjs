import { createRequire } from 'node:module';
import path from 'node:path';
import { RefusalError, addressOfPage, guard, readBody, reply } from '../server/webui-http.mjs';
import { bindTrust, isRemote, makeTrust } from '../server/webui-trust.mjs';
import { PROTOCOL, pairing, reachRefusal, socketRefusal, terminalSettings } from './terminal-access.mjs';
import { terminalHost } from './terminal-host.mjs';

const load = createRequire(import.meta.url);
const SOCKETS_MAX = 32;
const MESSAGE_MAX = 1024 * 1024;
const CHECK_MS = 5000;
const REASONS = { 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' };

const VENDOR = {
  '/v2/vendor/xterm.mjs': '@xterm/xterm/lib/xterm.mjs',
  '/v2/vendor/xterm.css': '@xterm/xterm/css/xterm.css',
  ...Object.fromEntries(
    ['fit', 'image', 'search', 'unicode-graphemes', 'web-links', 'webgl'].map((name) => [
      `/v2/vendor/addon-${name}.mjs`,
      `@xterm/addon-${name}/lib/addon-${name}.mjs`,
    ]),
  ),
  '/v2/vendor/terminal-marks.mjs': path.join(import.meta.dirname, 'terminal-marks.mjs'),
};

const found = (name) => {
  try {
    return path.isAbsolute(name) ? name : load.resolve(name);
  } catch {
    return null;
  }
};

export const vendorFiles = () =>
  Object.fromEntries(
    Object.entries(VENDOR)
      .map(([url, name]) => [url, found(name), name])
      .filter(([, file]) => file !== null)
      .map(([url, file, name]) => [
        url,
        [file, name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'],
      ]),
  );

function refuse(socket, [status, words]) {
  const body = JSON.stringify({ error: words });
  socket.end(
    [
      `HTTP/1.1 ${status} ${REASONS[status]}`,
      'Content-Type: application/json',
      `Content-Length: ${Buffer.byteLength(body)}`,
      'Connection: close',
      '',
      body,
    ].join('\r\n'),
  );
}

export function terminalRoutes({ root, home, port, trust, env = process.env, ...options }) {
  const { WebSocketServer } = load('ws');
  const settings = terminalSettings(home);
  const pairs = pairing({ home, port });
  const sockets = new Map();
  const recheck = () => {
    for (const [ws, req] of sockets) {
      if (socketRefusal(req, { settings, pairs, env })) {
        ws.close(4403, 'No longer allowed');
      } else {
        ws.ping();
      }
    }
  };
  const host = terminalHost({ root, home, settings, pairs, recheck, ...options });
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: MESSAGE_MAX,
    perMessageDeflate: false,
    handleProtocols: () => PROTOCOL,
  });

  const status = (req, res) => {
    const refused = reachRefusal(req, { settings, env });
    if (refused === null) {
      pairs.ready();
    }
    reply(res, 200, {
      missing: host.missing,
      open: refused === null,
      words: refused?.[1] ?? null,
      here: !isRemote(req),
      codeFile: isRemote(req) ? null : pairs.codeFile,
    });
  };
  const pair = async (req, res) => {
    try {
      const refused = reachRefusal(req, { settings, env });
      if (refused) {
        throw new RefusalError(...refused);
      }
      guard(req);
      const { code } = (await readBody(req, 1024)) ?? {};
      reply(res, 200, { key: pairs.pair(code, req.headers['user-agent']) });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  const turnOn = async (req, res) => {
    try {
      if (isRemote(req)) {
        throw new RefusalError(403, 'This can be changed at your PC only.');
      }
      guard(req);
      await readBody(req, 1024);
      settings.change({ on: true });
      reply(res, 200, { ok: true });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  const http = ({ req, res, url }) => {
    if (url.pathname === '/terminal' && req.method === 'GET') {
      status(req, res);
    } else if (url.pathname === '/terminal/pair' && req.method === 'POST') {
      void pair(req, res);
    } else if (url.pathname === '/terminal/on' && req.method === 'POST') {
      void turnOn(req, res);
    } else {
      return false;
    }
    return true;
  };

  const connected = (ws, req) => {
    const client = {
      id: Math.random().toString(36).slice(2),
      remote: isRemote(req),
      send: (message) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify(message));
        }
      },
    };
    const leave = host.join(client);
    sockets.set(ws, req);
    ws.on('message', (data, binary) => {
      if (binary) {
        ws.close(1003);
        return;
      }
      let message = null;
      try {
        message = JSON.parse(data.toString('utf8'));
      } catch {
        ws.close(1007);
        return;
      }
      void host.take(client, message);
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      sockets.delete(ws);
      leave();
    });
  };
  const upgrade = (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    bindTrust(req, makeTrust({ port: req.socket.localPort, remote: trust }));
    if (addressOfPage(req)?.pathname !== '/terminal/socket') {
      refuse(socket, [404, 'There is no socket here.']);
      return;
    }
    const refused = socketRefusal(req, { settings, pairs, env });
    if (refused) {
      refuse(socket, refused);
      return;
    }
    if (sockets.size >= SOCKETS_MAX) {
      refuse(socket, [503, 'Too many pages use the terminal.']);
      return;
    }
    server.handleUpgrade(req, socket, head, connected);
  };
  const check = setInterval(recheck, CHECK_MS);
  check.unref();
  const close = async () => {
    clearInterval(check);
    for (const ws of sockets.keys()) {
      ws.terminate();
    }
    const ended = host.close();
    pairs.close();
    server.close();
    await ended;
  };
  return { http, upgrade, close, link: pairs.link };
}
