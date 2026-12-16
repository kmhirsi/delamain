import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { OrchError } from './webui-procs.mjs';

const BODY_MAX_IMAGES = 36 * 1024 * 1024;

async function post(req, res, run) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const [status, value] = run(await readBody(req, BODY_MAX_IMAGES));
    reply(res, status, value);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

function read(orch, { req, res, url }) {
  if (!orch.chats() || !ownHost(req)) {
    reply(res, 403, { error: 'Turn on "Show orchestrator chats" in Settings.' });
    return;
  }
  if (url.pathname === '/sessions') {
    reply(res, 200, { sessions: orch.sessions() });
    return;
  }
  const chat = orch.chat(url.searchParams.get('chat') ?? '');
  reply(res, chat ? 200 : 404, chat ?? { error: 'No such chat.' });
}

function feed(orch, { req, res, url }) {
  const parent = Number(url.searchParams.get('parent'));
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the own address reads the feed.' });
    return;
  }
  if (!Number.isInteger(parent) || parent <= 0) {
    reply(res, 400, { error: 'The parent must be an issue number.' });
    return;
  }
  reply(res, 200, orch.feed(parent));
}

function changeSettings(orch, body, saved) {
  if (body?.provider !== undefined) {
    orch.setDefaultProvider(body.provider);
    void saved?.();
    return [200, { provider: body.provider }];
  }
  if (body?.autoMerge !== undefined) {
    orch.setAutoMerge(body.autoMerge);
    return [200, { autoMerge: body.autoMerge }];
  }
  if (body?.demonstrator !== undefined) {
    orch.setDemonstrator(body.demonstrator);
    return [200, { demonstrator: body.demonstrator }];
  }
  if (body?.permissionMode !== undefined) {
    orch.setPermissionMode(body.permissionMode);
    return [200, { permissionMode: body.permissionMode }];
  }
  if (typeof body?.chats !== 'boolean') {
    throw new OrchError(400, 'The chats setting must be true or false.');
  }
  orch.setChats(body.chats);
  return [200, { chats: body.chats }];
}

export function chatRoutes(orch, changed, saved) {
  const posts = {
    '/orch': (body) => {
      const result = orch.act(body);
      return [body.action === 'stop' ? 200 : 202, result];
    },
    '/settings': (body) => changeSettings(orch, body, saved),
  };
  return (req, res, url) => {
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, (body) => {
        const done = posts[url.pathname](body);
        changed();
        return done;
      });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/orch/feed') {
      feed(orch, { req, res, url });
      return true;
    }
    if (req.method === 'GET' && (url.pathname === '/sessions' || url.pathname === '/transcript')) {
      read(orch, { req, res, url });
      return true;
    }
    return false;
  };
}
