import { createServer } from 'node:http';
import { foldersRoute, openRoute, reposRoute, stopRoute } from '../home/webui-repos.mjs';
import { projectRoutes } from '../home/webui-projects.mjs';
import { BAD_ADDRESS, addressOfPage, listenOn, ownHost, reply } from './webui-http.mjs';
import { serveAsset } from './webui-server.mjs';
import { bindTrust, localPage, makeTrust, remoteRefusal } from './webui-trust.mjs';

const HOST = '127.0.0.1';
const PAGE = '/v2/shell/projects.html';
export const LAUNCHER_PORT = 4470;

function routesOf({ home, spawn, git }) {
  const root = null;
  return {
    reads: { '/repos': reposRoute({ root, home }), '/repos/folders': foldersRoute({ root, home }) },
    posts: {
      ...projectRoutes({ home, git }),
      '/repos/open': openRoute({ root, home, spawn }),
      '/repos/stop': stopRoute({ root, home }),
    },
  };
}

function answer({ reads, posts }, req, res) {
  bindTrust(req, makeTrust({ port: req.socket.localPort }));
  const page = localPage(req);
  if (page) {
    res.writeHead(302, { location: page }).end();
    return;
  }
  const refusal = remoteRefusal(req) ?? (ownHost(req) ? null : 'Only the Delamain address can read this.');
  if (refusal) {
    reply(res, 403, { error: refusal });
    return;
  }
  const url = addressOfPage(req);
  if (url === null) {
    reply(res, 400, { error: BAD_ADDRESS });
    return;
  }
  if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
    void posts[url.pathname](req, res);
  } else if (req.method !== 'GET') {
    res.writeHead(405).end();
  } else if (Object.hasOwn(reads, url.pathname)) {
    void reads[url.pathname]({ req, res, url });
  } else {
    serveAsset(req, res, url.pathname === '/' ? PAGE : url.pathname);
  }
}

const TAKEN = new Set(['EADDRINUSE', 'EACCES']);

export async function startLauncher({ home, port = LAUNCHER_PORT, spawn, git }) {
  const routes = routesOf({ home, spawn, git });
  const server = createServer((req, res) => answer(routes, req, res));
  try {
    await listenOn(server, port, HOST);
  } catch (error) {
    if (!TAKEN.has(error.code)) {
      throw error;
    }
    await listenOn(server, 0, HOST);
  }
  return {
    url: `http://${HOST}:${server.address().port}/`,
    close: async () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
