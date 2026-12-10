// The plumbing every route module of the Web UI shares: who may ask, the JSON body, the JSON answer and the
// errors that carry an HTTP status.

const BODY_MAX = 64 * 1024;

/** A request that runs nothing, with its HTTP status. */
export class RefusalError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RefusalError';
    this.status = status;
  }
}

/** Bad input; the message is for the owner. */
export class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
  }
}

/** A page of another site can reach this server by a name that it points here: only the own address reads. */
export const ownHost = (req) => req.headers.host === `127.0.0.1:${req.socket.localPort}`;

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

/** Only the page of this server may act: a browser sends the origin of the page, and a page cannot fake it. */
export function guard(req, origin) {
  if (req.headers.origin !== origin) {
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
