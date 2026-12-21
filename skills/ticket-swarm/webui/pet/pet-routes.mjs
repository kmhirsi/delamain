import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { shoot as realShoot } from '../server/webui-shot.mjs';
import { checkAttach, checkText } from './pet-prompt.mjs';
import { EFFORTS, MODELS, MODES, PetError, petSessions } from './pet-session.mjs';

const BODY_MAX = 128 * 1024;
const WIDTH = [800, 1600];

const pick = (value, allowed) => (allowed.includes(value) ? value : undefined);

function settingsOf(body) {
  return {
    model: pick(body?.model, MODELS),
    mode: pick(body?.mode, MODES),
    effort: pick(body?.effort, EFFORTS),
  };
}

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export function pictureTaker({ root, shoot = realShoot }) {
  let n = 0;
  return async (port, attach) => {
    n += 1;
    const out = path.join(root, '.claude', 'swarm', 'pet', 'shots', `${Date.now()}-${n}.png`);
    const hash = attach.hash.startsWith('#') ? attach.hash : `#${attach.hash}`;
    const width = Math.min(WIDTH[1], Math.max(WIDTH[0], Math.round(Number(attach.width) || 1280)));
    const theme = attach.theme === 'light' ? 'light' : 'dark';
    await shoot(`http://127.0.0.1:${port}/?nopet${hash}`, out, { width, theme });
    const data = await readFile(out);
    await rm(out, { force: true });
    return data.toString('base64');
  };
}

export function petRoutes({ root, spawn, shoot, sessions: given, onEdit }) {
  const take = pictureTaker({ root, ...(shoot ? { shoot } : {}) });
  let port = 0;
  const sessions =
    given ??
    petSessions({
      root,
      ...(spawn ? { spawn } : {}),
      picture: (attach) => take(port, attach),
      ...(onEdit ? { onEdit } : {}),
    });

  const posts = {
    '/pet/send': (body) => {
      const text = checkText(body?.text);
      if (!text) {
        throw new PetError(400, 'Write a message first.');
      }
      const attach = { ...checkAttach(body?.attach), width: body?.attach?.width, theme: body?.attach?.theme };
      return sessions.send({ id: body?.id || null, text, attach, settings: defined(settingsOf(body?.settings)) });
    },
    '/pet/answer': (body) => {
      const choice = pick(body?.choice, ['yes', 'always', 'no']);
      if (!choice || typeof body?.ask !== 'string') {
        throw new PetError(400, 'Answer yes, always or no.');
      }
      return sessions.answer({ id: body.id, ask: body.ask, choice });
    },
    '/pet/stop': (body) => sessions.stop({ id: body?.id }),
    '/pet/set': (body) => sessions.set({ id: body?.id, ...defined(settingsOf(body)) }),
  };

  const handle = (req, res, url) => {
    if (!url.pathname.startsWith('/pet/')) {
      return false;
    }
    port = req.socket.localPort;
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void (async () => {
        try {
          guard(req, `http://127.0.0.1:${req.socket.localPort}`);
          reply(res, 200, await posts[url.pathname](await readBody(req, BODY_MAX)));
        } catch (error) {
          reply(res, error.status ?? 500, { error: error.message });
        }
      })();
      return true;
    }
    if (req.method === 'GET' && (url.pathname === '/pet/thread' || url.pathname === '/pet/threads')) {
      if (!ownHost(req)) {
        reply(res, 403, { error: 'Only the Web UI address can read this.' });
        return true;
      }
      if (url.pathname === '/pet/threads') {
        reply(res, 200, { threads: sessions.list() });
        return true;
      }
      const since = Number(url.searchParams.get('since') ?? -1);
      void sessions.view({ id: url.searchParams.get('id'), since: Number.isFinite(since) ? since : -1 }).then(
        (value) => reply(res, 200, value),
        (error) => reply(res, error.status ?? 500, { error: error.message }),
      );
      return true;
    }
    return false;
  };
  return Object.assign(handle, { close: () => sessions.close() });
}
