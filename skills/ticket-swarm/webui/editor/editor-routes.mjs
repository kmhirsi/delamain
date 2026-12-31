import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { chatsEditing } from '../pet/pet-routes.mjs';
import { guard, readBody, RefusalError, reply } from '../server/webui-http.mjs';
import { isRemote } from '../server/webui-trust.mjs';
import { busyTrees } from './editor-busy.mjs';
import { changer } from './editor-change.mjs';
import { EDIT_MAX, hashNow, mergeTexts, readForEdit, saveFile, whyReadOnly } from './editor-files.mjs';
import { serverInstalls } from './editor-installs.mjs';
import { JSON_SCHEMAS } from './editor-languages.mjs';
import { baseText, blameOf, changedIn, findInRepo, replaceInRepo } from './editor-git.mjs';
import { languageHub } from './editor-language.mjs';
import { placeIn } from './editor-paths.mjs';
import { decode, plainOf } from './editor-text.mjs';
import { repoTools } from './editor-tools.mjs';
import { repoTrust } from './editor-trust.mjs';

const BODY_MAX = 3 * EDIT_MAX;
const OPEN_MAX = 200;
const HELP_MAX = 2 * 1024 * 1024;
const LOOK_MS = 4000;
const AWAY = 'On another device files can only be read. Change them on the computer that runs Delamain.';
const FROM_AWAY = new Set(['/editor/open', '/editor/state', '/editor/base', '/editor/blame', '/editor/find']);

const textIn = (value) => {
  if (typeof value !== 'string' || value.length > HELP_MAX) {
    throw new RefusalError(413, 'This file is too large for this.');
  }
  return value;
};

const answerTo = async ({ req, res, pathname }, run) => {
  try {
    guard(req);
    const away = isRemote(req);
    if (away && !FROM_AWAY.has(pathname)) {
      throw new RefusalError(403, AWAY);
    }
    const body = await readBody(req, BODY_MAX);
    if (!body || typeof body !== 'object') {
      throw new RefusalError(400, 'The request is empty.');
    }
    reply(res, 200, (await run(body, away)) ?? null);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
};

export function editorRoutes({ root, home, spawn, installing = {} }) {
  const trust = repoTrust({ root, home });
  const busy = busyTrees({ root });
  const tools = repoTools({ root, trusted: trust.is });
  const installs = serverInstalls({ root, home, ...installing });
  const language = languageHub({ root, home, trusted: trust.is, installs });
  const agent = changer({ root, ...(spawn ? { spawn } : {}) });
  let seen = { at: -Infinity, files: new Map() };

  const place = (file) => placeIn(root, file);
  const whole = (file) => {
    const at = place(file);
    if (/(?:^|\/)node_modules\//u.test(at.real)) {
      throw new RefusalError(403, 'This file belongs to an installed package.');
    }
    return at;
  };

  const whyNot = async (view, away) => (away ? AWAY : (whyReadOnly(view) ?? (await busy(view.real ?? view.path))));

  const editorsOf = (full) =>
    chatsEditing(root)
      .filter(({ file }) => path.relative(path.resolve(root, file), full) === '')
      .map(({ chat, name, model, at }) => ({ chat, name, model, at }));

  const noteMoves = async () => {
    if (Date.now() - seen.at < LOOK_MS) {
      return;
    }
    const before = seen.files;
    seen = { at: Date.now(), files: before };
    const files = await changedIn(root);
    seen = { at: Date.now(), files };
    const moved = [...new Set([...before.keys(), ...files.keys()])].filter(
      (full) => before.get(full) !== files.get(full),
    );
    language.changed(moved);
  };

  const open = async ({ path: file }, away) => {
    const view = readForEdit(root, file);
    const { full, real } = place(file);
    const { status, offer } = await language.describe(file, { probing: !away });
    return {
      ...view,
      ...(view.kind === 'text' ? { text: plainOf(view.text) } : {}),
      readOnly: await whyNot({ ...view, real }, away),
      tools: tools.describe(full),
      language: status,
      offer: away ? null : offer,
      trust: trust.answer(),
      heavy: view.size > HELP_MAX,
    };
  };

  const state = async ({ files }, away) => {
    if (!Array.isArray(files) || files.length > OPEN_MAX) {
      throw new RefusalError(400, 'Send the open files.');
    }
    void noteMoves();
    const rows = await Promise.all(
      files.map(async (file) => {
        try {
          const { full, real } = place(file);
          const view = { path: real };
          const why = await whyNot(view, away);
          return {
            path: file,
            hash: hashNow(root, file),
            readOnly: why,
            editors: editorsOf(full),
            checks: language.stampOf(full),
          };
        } catch {
          return { path: file, hash: null, readOnly: null, editors: [] };
        }
      }),
    );
    return { files: rows };
  };

  const save = async (body) => {
    const { real } = whole(body.path);
    const why = await busy(real);
    if (why) {
      throw new RefusalError(423, why);
    }
    const saved = saveFile(root, body);
    if (saved.saved) {
      const { full } = place(body.path);
      language.changed([full]);
      language.saved(full, body.text);
      return saved;
    }
    return saved.text === undefined ? saved : { ...saved, text: plainOf(saved.text) };
  };

  const takeDocs = (body) => {
    const docs = Array.isArray(body.docs) ? body.docs : [];
    if (docs.length > OPEN_MAX) {
      throw new RefusalError(400, 'Too many files are open.');
    }
    language.take(
      docs.map(({ path: file, text, n }) => ({ file, full: place(file).full, text: textIn(text), n: Number(n) })),
    );
  };

  const ask = (body) => {
    if (!language.knows(body.what)) {
      throw new RefusalError(400, 'There is no such question.');
    }
    takeDocs(body);
    const { what, path: file, at, range, newName, trigger, diagnostics } = body;
    return language.ask({ what, file, full: place(file).full, at, range, newName, trigger, diagnostics });
  };

  const outside = ({ id }) => {
    const full = language.outsideFile(String(id));
    if (!full) {
      throw new RefusalError(404, 'This file is not open any more. Go to the definition again.');
    }
    if (statSync(full).size > EDIT_MAX) {
      throw new RefusalError(413, 'This file is too large to show.');
    }
    const found = decode(readFileSync(realpathSync(full)));
    return { kind: found ? 'text' : 'binary', text: found ? plainOf(found.text) : '', name: path.basename(full) };
  };

  const answer = (body) => {
    if (!['yes', 'no'].includes(body.answer)) {
      throw new RefusalError(400, 'Answer yes or no.');
    }
    trust.set(body.answer);
    return { trust: trust.answer() };
  };

  const replace = async (body) => {
    const files = Array.isArray(body.files) ? body.files : [];
    const held = new Map(await Promise.all(files.map(async (file) => [file, await busy(place(file).real)])));
    const rows = replaceInRepo(root, body, { why: (view) => whyReadOnly(view) ?? held.get(view.path) ?? null });
    language.changed(files.map((file) => place(file).full));
    return { files: rows };
  };

  const listed = async (again = false) => ({ languages: await language.list({ again }), here: installs.shown });

  const onServers =
    (run) =>
    async ({ id, answer: given }) => {
      await run(String(id), given);
      return listed();
    };

  const schemas = () => {
    const dir = installs.dirOf('json');
    return {
      schemas: Object.entries(dir ? JSON_SCHEMAS : {}).map(([name, fileMatch]) => ({
        name,
        fileMatch,
        schema: JSON.parse(readFileSync(path.join(dir, 'schemas', name), 'utf8')),
      })),
    };
  };

  const change = (body) => {
    if (!trust.is()) {
      throw new RefusalError(403, 'Trust this repo first: an agent reads the instructions and the hooks of the repo.');
    }
    place(body.path);
    return agent.change(body);
  };

  const posts = {
    '/editor/open': open,
    '/editor/state': state,
    '/editor/outside': outside,
    '/editor/save': save,
    '/editor/merge': mergeTexts,
    '/editor/base': ({ path: file }) => baseText(root, file),
    '/editor/blame': (body) => blameOf(root, body),
    '/editor/find': (body) => findInRepo(root, body),
    '/editor/replace': replace,
    '/editor/lint': ({ path: file, text }) => tools.lint({ full: place(file).full, text: textIn(text) }),
    '/editor/fix': ({ path: file, text }) => tools.fix({ full: place(file).full, text: textIn(text) }),
    '/editor/format': ({ path: file, text }) => tools.format({ full: place(file).full, text: textIn(text) }),
    '/editor/ask': ask,
    '/editor/resolve': ({ path: file, item }) => language.resolve({ file, full: place(file).full, item }),
    '/editor/diagnose': (body) => {
      takeDocs(body);
      return language.diagnose({ file: body.path, full: place(body.path).full });
    },
    '/editor/trust': answer,
    '/editor/languages': ({ again }) => listed(again === true),
    '/editor/languages/install': onServers(installs.start),
    '/editor/languages/cancel': onServers(installs.cancel),
    '/editor/languages/remove': onServers(installs.remove),
    '/editor/languages/answer': onServers(installs.answer),
    '/editor/schemas': schemas,
    '/editor/change': change,
    '/editor/change/stop': ({ id }) => agent.stop(id),
  };

  const handle = (req, res, url) => {
    if (req.method !== 'POST' || !Object.hasOwn(posts, url.pathname)) {
      return false;
    }
    void answerTo({ req, res, pathname: url.pathname }, posts[url.pathname]);
    return true;
  };

  return Object.assign(handle, {
    close: () => {
      agent.close();
      return Promise.all([tools.close(), language.close(), installs.close()]);
    },
  });
}
