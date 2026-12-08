// The routes of the proofs: `GET /proofs`, `GET /proof/...` and `POST /demo`. Only the own address reads them.
import { createReadStream, statSync } from 'node:fs';
import { ownHost } from './webui-chat.mjs';
import { guard, readBody, reply } from './webui-control.mjs';
import { listProofs, proofFile, startDemo } from './webui-proofs.mjs';

const PREFIX = '/proof/';

/** `GET /proofs?parent=<n>` */
function list(root, { res, url }) {
  const parent = Number(url.searchParams.get('parent'));
  if (!Number.isInteger(parent) || parent <= 0) {
    reply(res, 400, { error: 'Send the number of a parent.' });
    return;
  }
  try {
    reply(res, 200, listProofs(root, parent));
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

/** `GET /proof/p<n>/<milestone>-<k>/<file>` */
function send(root, { res, url }) {
  const found = proofFile(root, url.pathname.slice(PREFIX.length));
  if (!found) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': found.type,
    'content-length': statSync(found.path).size,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  createReadStream(found.path)
    .on('error', () => res.destroy())
    .pipe(res);
}

/** `POST /demo` with `{ parent, at }` */
async function demo({ root, spawn, changed }, req, res) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const { parent, at } = (await readBody(req)) ?? {};
    const done = startDemo(root, parent, at, spawn);
    changed?.();
    reply(res, 200, done);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/**
 * The handler of the proof routes; it returns true when it took the request.
 * @param {{ root: string, spawn?: Function, changed?: () => void }} options
 */
export function proofRoutes(options) {
  const { root } = options;
  return (req, res, url) => {
    if (req.method === 'POST' && url.pathname === '/demo') {
      void demo(options, req, res);
      return true;
    }
    const read = url.pathname === '/proofs' ? list : url.pathname.startsWith(PREFIX) && send;
    if (req.method !== 'GET' || !read) {
      return false;
    }
    if (ownHost(req)) {
      read(root, { res, url });
    } else {
      reply(res, 403, { error: 'Only the Web UI address can read a proof.' });
    }
    return true;
  };
}
