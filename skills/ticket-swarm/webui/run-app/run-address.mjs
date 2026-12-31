import { connect, createServer } from 'node:net';
import { stripVTControlCharacters } from 'node:util';

const PRINTED = /(?<scheme>https?:\/\/)(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(?<port>\d{2,5})(?=[^\d])/iu;
const KEPT = 400;
const KNOCK_MS = 700;

export function addressReader() {
  let tail = '';
  return (data) => {
    tail = `${tail}${data}`.slice(-KEPT - data.length);
    const found = PRINTED.exec(stripVTControlCharacters(tail))?.groups;
    tail = tail.slice(-KEPT);
    const port = Number(found?.port);
    return port > 0 && port < 65_536 ? { scheme: found.scheme.toLowerCase(), host: 'localhost', port, path: '' } : null;
  };
}

const knock = (port, host) =>
  new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(KNOCK_MS, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

export const answers = async (port) =>
  (await Promise.all([knock(port, '127.0.0.1'), knock(port, '::1')])).some(Boolean);

const canListen = (port, host) =>
  new Promise((resolve) => {
    const server = createServer();
    server.once('error', ({ code }) => resolve(code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT'));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });

export async function freePort(from, taken = new Set()) {
  for await (const port of Array.from({ length: 200 }, (_, n) => from + n)) {
    if (port < 65_536 && !taken.has(port) && (await canListen(port, '127.0.0.1')) && (await canListen(port, '::1'))) {
      return port;
    }
  }
  throw new Error('No free port was found.');
}
