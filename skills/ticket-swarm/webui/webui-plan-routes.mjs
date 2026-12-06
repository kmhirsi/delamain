// The plan routes of the Web UI (SPEC 5.5): `POST /plan`, `POST /plan/answer`, `POST /plan/edit`, `POST /plan/change`,
// `POST /plan/fix`, `GET /plan?id=` and the tracker
// writes of `webui-draft-routes.mjs`.
import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { knownUnits } from '../runner/pipeline.mjs';
import { ownHost } from './webui-chat.mjs';
import { guard, readBody, reply } from './webui-control.mjs';
import { estimate, warnings } from './webui-draft-hints.mjs';
import { draftPosts } from './webui-draft-routes.mjs';
import { landedOf } from './webui-insights.mjs';
import { listLessons } from './webui-lessons.mjs';
import {
  answer,
  change,
  createSession,
  editDraft,
  fix,
  listSessions,
  loadSession,
  mergedDraft,
  reopen,
} from './webui-plan.mjs';

/** The session with the hints of its draft (SPEC 5.5): the warnings of each ticket and the estimate of the draft. */
function hintsOf(session, { root, home }) {
  if (!session.draft) {
    return session;
  }
  const lessons = listLessons({ root, home });
  const units = knownUnits(root);
  const tickets = (session.draft.tickets ?? []).map((t) => Object.assign(t, { warnings: warnings(t, lessons, units) }));
  return { ...session, draft: { ...session.draft, tickets }, estimate: estimate(tickets, landedOf(root)) };
}

async function post(req, res, run) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    reply(res, 200, await run(await readBody(req)));
  } catch (error) {
    const { parent, created } = error;
    reply(res, error.status ?? 500, { error: error.message, parent, created });
  }
}

/** `GET /plan?id=`: one session; with no id, the sessions of the repo. */
function read({ root, home }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a plan.' });
    return;
  }
  try {
    const id = url.searchParams.get('id');
    if (!id) {
      reply(res, 200, { sessions: listSessions({ home, root }) });
      return;
    }
    const session = loadSession({ home, id });
    if (!session) {
      reply(res, 404, { error: 'No such session.' });
      return;
    }
    reply(res, 200, hintsOf({ ...session, draft: mergedDraft(session) }, { root, home }));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/**
 * The plan routes. The handler returns true when it took the request; `changed` runs after a change.
 * `POST /plan/answer` takes `{ id, answers }`, or `{ id, reopen }` to open a settled decision again.
 * `POST /plan/edit` takes `{ id, ticket, edit?, drop?: true, undo?: true, keep?: true, discard?: true }`; it runs no
 * turn. `POST /plan/fix` takes `{ id, ticket? }`: one turn suggests a fix of the warnings of that ticket, or of all.
 * `POST /plan/change` takes `{ id, comment, ticket? }`: one turn rewrites that ticket, or the whole draft.
 * `POST /plan/publish` takes `{ id, confirm }`; `POST /ticket/quick` takes `{ title, body, model, unit?, confirm }`.
 * `POST /ticket/warnings` takes `{ title, body, model, unit? }` and replies `{ warnings }`; it writes nothing.
 * `exec` runs the tracker writes; `saved` runs after them, also when one failed, and no reply waits for it.
 * @param {{ root: string, home?: string, exec: import('./webui-control.mjs').Exec, spawn?: Function,
 *   changed?: () => void, saved?: () => unknown }} options
 */
export function planRoutes({ root, home = homedir(), exec, spawn = nodeSpawn, changed, saved }) {
  const posts = {
    ...draftPosts({ root, home, exec, saved }),
    '/plan': async (body) => createSession({ home, root, idea: body?.idea, issue: body?.issue, spawn }),
    '/plan/answer': async (body) => {
      if (typeof body?.reopen === 'string') {
        return reopen({ home, id: body?.id, decision: body.reopen });
      }
      return answer({ home, id: body?.id, answers: body?.answers, spawn });
    },
    '/plan/change': async (body) =>
      hintsOf(await change({ home, id: body?.id, comment: body?.comment, ticket: body?.ticket ?? null, spawn }), {
        root,
        home,
      }),
    '/plan/fix': async (body) => {
      const session = await fix({ home, root, id: body?.id, ticket: body?.ticket ?? null, spawn });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/edit': async (body) => {
      const { id, ticket, edit, drop, undo, keep, discard } = body ?? {};
      return hintsOf(await editDraft({ home, id, ticket, edit, drop, undo, keep, discard }), { root, home });
    },
  };
  // The reads that write nothing: no `changed` after them.
  const reads = {
    '/ticket/warnings': async (body) => ({
      warnings: warnings(
        { title: body?.title, body: body?.body, model: body?.model, unit: body?.unit },
        listLessons({ root, home }),
        knownUnits(root),
      ),
    }),
  };
  return (req, res, url) => {
    if (req.method === 'POST' && Object.hasOwn(reads, url.pathname)) {
      void post(req, res, async (body) => reads[url.pathname](body));
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, async (body) => {
        const session = await posts[url.pathname](body);
        changed?.();
        return session;
      });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan') {
      read({ root, home }, { req, res, url });
      return true;
    }
    return false;
  };
}
