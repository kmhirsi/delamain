import { connect } from 'node:net';
import { text } from 'node:stream/consumers';

export async function rawRequest(port, address, headers = {}) {
  const socket = connect(Number(port), '127.0.0.1');
  const lines = Object.entries({ Host: `127.0.0.1:${port}`, Connection: 'close', ...headers });
  socket.write([`GET ${address} HTTP/1.1`, ...lines.map((line) => line.join(': ')), '', ''].join('\r\n'));
  return Number((await text(socket)).split(' ')[1]);
}
