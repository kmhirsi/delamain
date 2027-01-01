import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTlsServer, request as tlsRequest } from 'node:https';
import { connect } from 'node:net';
import { selfSigned } from './self-signed.mjs';

const LOCAL = '127.0.0.1';
const HTTPS_PORT = 443;
const SET_BY_TAILSCALE = /^(?:tailscale-|x-forwarded-)/u;

const portOf = (host) => Number(/:(\d+)$/u.exec(host ?? '')?.[1] ?? HTTPS_PORT);

const listening = (server) =>
  new Promise((resolve) => {
    server.listen(0, LOCAL, () => resolve(server.address().port));
  });

const ended = (server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });

export function tailscaleGate({ host, targetOf, keepHost, caller }) {
  const origin = (port) => `https://${host}${port === HTTPS_PORT ? '' : `:${port}`}`;
  const sockets = new Set();
  let who = caller;

  const headersFor = (req, target) => {
    const sent = Object.entries(req.headers).filter(([name]) => !SET_BY_TAILSCALE.test(name));
    return {
      ...Object.fromEntries(sent),
      host: keepHost ? req.headers.host : new URL(target).host,
      'x-forwarded-for': who.ip,
      'x-forwarded-host': req.headers.host,
      'x-forwarded-proto': 'https',
      ...(who.login ? { 'tailscale-user-login': who.login } : {}),
    };
  };

  const forward = (req, res) => {
    const target = targetOf(portOf(req.headers.host));
    if (!target) {
      req.socket.destroy();
      return;
    }
    const onward = httpRequest(`${target}${req.url}`, { method: req.method, headers: headersFor(req, target) });
    onward.on('response', (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      res.flushHeaders();
      answer.pipe(res);
      answer.on('error', () => res.destroy());
    });
    onward.on('error', () => res.destroy());
    res.on('close', () => onward.destroy());
    req.pipe(onward);
  };

  const inside = createTlsServer(selfSigned(host), forward);
  const outside = createServer((req, res) => {
    res.writeHead(403).end();
  });
  const keep = (one) => {
    sockets.add(one);
    one.on('error', () => one.destroy());
    one.on('close', () => sockets.delete(one));
  };
  outside.on('connect', (req, socket, head) => {
    keep(socket);
    const [name, port] = req.url.split(':');
    if (name !== host || !targetOf(Number(port))) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      return;
    }
    const tunnel = connect(inside.address().port, LOCAL, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      tunnel.write(head);
      tunnel.pipe(socket).pipe(tunnel);
    });
    keep(tunnel);
    socket.on('close', () => tunnel.destroy());
    tunnel.on('close', () => socket.destroy());
  });

  const ready = Promise.all([listening(inside), listening(outside)]).then(([, port]) => `http://${LOCAL}:${port}`);

  const ask = async (url, { method = 'GET', headers = {}, body } = {}) => {
    await ready;
    const { host: asked, pathname, search } = new URL(url);
    return new Promise((resolve, reject) => {
      const sent = tlsRequest(
        {
          host: LOCAL,
          port: inside.address().port,
          servername: host,
          rejectUnauthorized: false,
          agent: false,
          method,
          path: `${pathname}${search}`,
          headers: { host: asked, ...headers },
        },
        (answer) => {
          let text = '';
          answer.setEncoding('utf8');
          answer.on('data', (chunk) => {
            text += chunk;
          });
          answer.on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, text }));
          answer.on('error', reject);
        },
      );
      sent.on('error', reject);
      sent.end(body);
    });
  };

  return {
    ready,
    ask,
    address: origin,
    as: (next) => {
      who = next;
    },
    close: async () => {
      await ready;
      for (const socket of sockets) {
        socket.destroy();
      }
      await Promise.all([ended(inside), ended(outside)]);
    },
  };
}
