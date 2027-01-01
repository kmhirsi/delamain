import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { BODY_MAX, checkMentions, checkPastes, checkSkill, checkUploads, previewUploads } from './pet-input.mjs';
import { branchFileView } from './pet-branch-file.mjs';
import { chatItem } from './pet-inbox.mjs';
import { sizeIn } from './chat-size.mjs';
import { typedCommand } from './pet-commands.mjs';
import { fileFinder, fileView, optionsOf, rawFile, uploadFile } from './pet-look.mjs';
import { checkAttach, checkText, PetError } from './pet-prompt.mjs';
import { PROVIDERS } from './pet-providers.mjs';
import { petSessions } from './pet-session.mjs';

const SMALL_MAX = 128 * 1024;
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
    window: sizeIn(body?.window),
  };
}

const listOf = (value) => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []);
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const roleIn = (role) =>
  role && typeof role === 'object' ? { plan: String(role.plan ?? ''), lens: String(role.lens ?? '') } : null;

function messageOf(root, body, uploads) {
  const pastes = checkPastes(body?.pastes);
  const typed = checkText(body?.text);
  const { skill, text: said } = typedCommand({ skill: checkSkill(body?.skill), text: typed ?? '' });
  if (!said && !skill && uploads.length === 0 && pastes.length === 0) {
    throw new PetError(400, 'Write a message first.');
  }
  return {
    id: body?.id || null,
    role: roleIn(body?.role),
    plain: body?.plain === true,
    text: said,
    attach: checkAttach(body?.attach),
    settings: defined(settingsOf(body?.settings)),
    skill,
    uploads,
    pastes,
    mentions: checkMentions(root, body?.mentions),
  };
}

const changeIn = (body) => ({ chat: String(body?.chat ?? ''), id: String(body?.id ?? '') });

const param = (url, name) => url.searchParams.get(name) ?? '';

const failed = (res) => (error) => reply(res, error.status ?? 500, { error: error.message });

const open = new Map();

export const chatsEditing = (root) => open.get(root)?.editing?.() ?? [];
export const chatsWaiting = (root) => (open.get(root)?.waiting?.() ?? []).map(chatItem);

export function petRoutes({ root, spawn, sessions: given, onEdit, onPlan, onAsks, home, git, boards }) {
  const sessions =
    given ??
    petSessions({
      root,
      ...(spawn ? { spawn } : {}),
      ...(onEdit ? { onEdit } : {}),
      ...(onAsks ? { onAsks } : {}),
      ...(onPlan ? { onPlan } : {}),
      ...(home ? { home } : {}),
      ...(git ? { git } : {}),
      ...(boards ? { boards } : {}),
    });
  open.set(root, sessions);
  const find = fileFinder({ root });

  const posts = {
    '/pet/send': (body) => sessions.send(messageOf(root, body, checkUploads(body?.uploads))),
    '/pet/preview': (body) => sessions.preview(messageOf(root, body, previewUploads(body?.uploads))),
    '/pet/answer': (body) => {
      const choice = Array.isArray(body?.answers) ? 'answered' : pick(body?.choice, ['yes', 'always', 'no']);
      if (!choice || typeof body?.ask !== 'string') {
        throw new PetError(400, 'Answer yes, always or no, or answer the questions.');
      }
      return sessions.answer({ id: body.id, ask: body.ask, choice, answers: body.answers });
    },
    '/pet/offer': (body) => {
      const state = pick(body?.state, ['added', 'refused']);
      if (!state) {
        throw new PetError(400, 'An offer is added or refused.');
      }
      return sessions.offer({ id: body.id, item: String(body.item ?? ''), state });
    },
    '/pet/went': (body) => sessions.went({ id: body?.id, item: String(body?.item ?? '') }),
    '/pet/act': (body) => sessions.act({ id: body?.id, item: String(body?.item ?? '') }),
    '/pet/act/undo': (body) => sessions.undoAct({ id: body?.id, item: String(body?.item ?? '') }),
    '/pet/act/told': (body) => {
      const state = pick(body?.state, ['done', 'refused', 'failed']);
      if (!state) {
        throw new PetError(400, 'An act is done, refused or failed.');
      }
      const say = typeof body?.say === 'string' ? body.say.slice(0, 300) : '';
      return sessions.toldAct({ id: body.id, item: String(body.item ?? ''), state, say });
    },
    '/pet/stop': (body) => sessions.stop({ id: body?.id }),
    '/pet/set': (body) => sessions.set({ id: body?.id, ...defined(settingsOf(body)) }),
    '/pet/size': (body) => sessions.setSize(body?.window),
    '/pet/move': (body) => sessions.moveTo({ id: body?.id, settings: defined(settingsOf(body?.settings)) }),
    '/pet/task': (body) => sessions.stopTask({ id: body?.id, task: String(body?.task ?? '') }),
    '/pet/change/accept': (body) => sessions.changes.accept(changeIn(body)),
    '/pet/change/discard': (body) => sessions.changes.discard(changeIn(body)),
    '/pet/change/undo': (body) => sessions.changes.undo(changeIn(body)),
    '/pet/draft/accept': (body) => sessions.drafts.accept({ id: String(body?.id ?? ''), drop: listOf(body?.drop) }),
    '/pet/draft/discard': (body) => sessions.drafts.discard({ id: String(body?.id ?? '') }),
    '/pet/draft/commit': (body) => sessions.drafts.commit({ id: String(body?.id ?? ''), message: body?.message }),
  };

  const gets = {
    '/pet/threads': () => ({ threads: sessions.list() }),
    '/pet/thread': (url) => {
      const since = Number(url.searchParams.get('since') ?? -1);
      const role = param(url, 'plan') ? { plan: param(url, 'plan'), lens: param(url, 'lens') } : null;
      return sessions.view({ id: param(url, 'id'), role, since: Number.isFinite(since) ? since : -1 });
    },
    '/pet/options': () => optionsOf({ root, known: sessions.skills?.() ?? [], ...(home ? { home } : {}) }),
    '/pet/file': (url) =>
      param(url, 'branch')
        ? branchFileView(root, param(url, 'branch'), param(url, 'path'))
        : fileView(root, param(url, 'path')),
    '/pet/files': (url) => find(param(url, 'q')),
    '/pet/task-output': (url) => sessions.taskOutput({ id: param(url, 'id'), task: param(url, 'task') }),
    '/pet/drafts': () => ({ drafts: sessions.drafts.open() }),
    '/pet/draft': (url) => sessions.drafts.full({ id: param(url, 'id') }),
  };
  const bytes = {
    '/pet/raw': (url) => rawFile(root, param(url, 'path')),
    '/pet/upload': (url) => uploadFile(sessions.dir, param(url, 'id'), param(url, 'name')),
    '/pet/draft/sheet': (url) => sessions.drafts.sheet({ id: param(url, 'id'), file: param(url, 'path') }),
  };

  async function post(req, res, url) {
    guard(req);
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
