import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { shoot as realShoot } from '../server/webui-shot.mjs';
import { BODY_MAX, checkMentions, checkPastes, checkSkill, checkUploads, previewUploads } from './pet-input.mjs';
import { fileFinder, fileView, optionsOf, rawFile, uploadFile } from './pet-look.mjs';
import { checkAttach, checkText, PetError } from './pet-prompt.mjs';
import { PROVIDERS } from './pet-providers.mjs';
import { petSessions } from './pet-session.mjs';

const SMALL_MAX = 128 * 1024;
const WIDTH = [800, 1600];
const BIG = new Set(['/pet/send', '/pet/preview']);
const SAFE_BYTES = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

const pick = (value, allowed) => (allowed.includes(value) ? value : undefined);
const text = (value) => (typeof value === 'string' && value ? value : undefined);

function settingsOf(body) {
  return {
    provider: pick(body?.provider, Object.keys(PROVIDERS)),
    model: text(body?.model),
    mode: text(body?.mode),
    effort: text(body?.effort),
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

function messageOf(root, body, uploads) {
  const skill = checkSkill(body?.skill);
  const pastes = checkPastes(body?.pastes);
  const said = checkText(body?.text);
  if (!said && !skill && uploads.length === 0 && pastes.length === 0) {
    throw new PetError(400, 'Write a message first.');
  }
  return {
    id: body?.id || null,
    text: said ?? '',
    attach: { ...checkAttach(body?.attach), width: body?.attach?.width, theme: body?.attach?.theme },
    settings: defined(settingsOf(body?.settings)),
    skill,
    uploads,
    pastes,
    mentions: checkMentions(root, body?.mentions),
  };
}

const param = (url, name) => url.searchParams.get(name) ?? '';

const failed = (res) => (error) => reply(res, error.status ?? 500, { error: error.message });

export function petRoutes({ root, spawn, shoot, sessions: given, onEdit, home }) {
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
  const find = fileFinder({ root });

  const posts = {
    '/pet/send': (body) => sessions.send(messageOf(root, body, checkUploads(body?.uploads))),
    '/pet/preview': (body) => sessions.preview(messageOf(root, body, previewUploads(body?.uploads))),
    '/pet/answer': (body) => {
      const choice = pick(body?.choice, ['yes', 'always', 'no']);
      if (!choice || typeof body?.ask !== 'string') {
        throw new PetError(400, 'Answer yes, always or no.');
      }
      return sessions.answer({ id: body.id, ask: body.ask, choice });
    },
    '/pet/stop': (body) => sessions.stop({ id: body?.id }),
    '/pet/set': (body) => sessions.set({ id: body?.id, ...defined(settingsOf(body)) }),
    '/pet/move': (body) => sessions.moveTo({ id: body?.id, settings: defined(settingsOf(body?.settings)) }),
    '/pet/task': (body) => sessions.stopTask({ id: body?.id, task: String(body?.task ?? '') }),
  };

  const gets = {
    '/pet/threads': () => ({ threads: sessions.list() }),
    '/pet/thread': (url) => {
      const since = Number(url.searchParams.get('since') ?? -1);
      return sessions.view({ id: param(url, 'id'), since: Number.isFinite(since) ? since : -1 });
    },
    '/pet/options': () => optionsOf({ root, known: sessions.skills?.() ?? [], ...(home ? { home } : {}) }),
    '/pet/file': (url) => fileView(root, param(url, 'path')),
    '/pet/files': (url) => find(param(url, 'q')),
    '/pet/task-output': (url) => sessions.taskOutput({ id: param(url, 'id'), task: param(url, 'task') }),
  };
  const bytes = {
    '/pet/raw': (url) => rawFile(root, param(url, 'path')),
    '/pet/upload': (url) => uploadFile(sessions.dir, param(url, 'id'), param(url, 'name')),
  };

  async function post(req, res, url) {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const body = await readBody(req, BIG.has(url.pathname) ? BODY_MAX : SMALL_MAX);
    reply(res, 200, await posts[url.pathname](body));
  }

  async function send(res, url) {
    const { type, data } = await bytes[url.pathname](url);
    res.writeHead(200, { 'content-type': type, ...SAFE_BYTES });
    res.end(data);
  }

  const handle = (req, res, url) => {
    if (!url.pathname.startsWith('/pet/')) {
      return false;
    }
    port = req.socket.localPort;
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, url).catch(failed(res));
      return true;
    }
    if (req.method !== 'GET' || !(Object.hasOwn(gets, url.pathname) || Object.hasOwn(bytes, url.pathname))) {
      return false;
    }
    if (!ownHost(req)) {
      reply(res, 403, { error: 'Only the Web UI address can read this.' });
      return true;
    }
    if (Object.hasOwn(bytes, url.pathname)) {
      void send(res, url).catch(failed(res));
      return true;
    }
    void Promise.resolve()
      .then(() => gets[url.pathname](url))
      .then((value) => reply(res, 200, value), failed(res));
    return true;
  };
  return Object.assign(handle, { close: () => sessions.close() });
}
