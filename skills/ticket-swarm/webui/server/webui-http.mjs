import { trustOf } from './webui-trust.mjs';

const BODY_MAX = 64 * 1024;

export class RefusalError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RefusalError';
    this.status = status;
  }
}

export class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
  }
}

export const ownHost = (req) => trustOf(req).hasHost(req.headers.host);

export async function readBody(req, max = BODY_MAX) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) {
      throw new RefusalError(413, 'The request is too long.');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RefusalError(400, 'The request is no JSON.');
  }
}

export function guard(req) {
  if (!trustOf(req).hasOrigin(req.headers.origin)) {
    throw new RefusalError(403, 'Only the Web UI page can run an action.');
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RefusalError(415, 'The request must be JSON.');
  }
}

export function reply(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

export const BAD_ADDRESS = 'This address cannot be read.';

export const addressOfPage = ({ url }) =>
  URL.canParse(url, 'http://127.0.0.1') ? new URL(url, 'http://127.0.0.1') : null;

const LISTEN_RETRY = new Set(['ENOBUFS']);

const listenOnce = (server, port, host) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

export async function listenOn(server, port, host, { tries = 6, waitMs = 250 } = {}, attempt = 1) {
  try {
    await listenOnce(server, port, host);
  } catch (error) {
    if (attempt >= tries || !LISTEN_RETRY.has(error?.code)) {
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, waitMs * attempt));
    await listenOn(server, port, host, { tries, waitMs }, attempt + 1);
  }
}
