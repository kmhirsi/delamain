// The routes of the Web UI server that only its own address reads: the chats, the detail of a ticket, its edit
// and its fix, the file of a health check and the definition file of an agent.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chatRoutes, ownHost } from './webui-chat.mjs';
import { guard, readBody, reply, swarmExec } from './webui-control.mjs';
import { insightsOf, RANGES } from './webui-insights.mjs';
import { lessonRoutes } from './webui-lesson-routes.mjs';
import { pipelineRoutes } from './webui-pipeline-routes.mjs';
import { planRoutes } from './webui-plan-routes.mjs';
import { definitions } from './webui-roster.mjs';
import { editTicket, fixTicket, ticketDetail } from './webui-ticket.mjs';

export { ownHost } from './webui-chat.mjs';

const SCOPES = new Set(['repo', 'all']);

/** `GET /insights?range=&scope=`: the insight numbers of a time range. Scope `all` reads the same repo for now. */
function insightsRoute({ root }, { res, url }) {
  const range = url.searchParams.get('range') ?? '7d';
  const scope = url.searchParams.get('scope') ?? 'repo';
  if (!Object.hasOwn(RANGES, range) || !SCOPES.has(scope)) {
    reply(res, 400, { error: 'The range is 24h, 7d, 30d or all, and the scope is repo or all.' });
    return;
  }
  try {
    reply(res, 200, insightsOf(root, range));
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

/** `GET /ticket?key=&n=`: the ticket text, its diff and its transcripts. */
async function ticket({ root, exec, home }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a ticket.' });
    return;
  }
  const [key, n] = ['key', 'n'].map((name) => url.searchParams.get(name));
  try {
    reply(res, 200, await ticketDetail({ root, key, n, exec, home }));
  } catch (error) {
    reply(res, error.name === 'ActionError' ? 400 : 500, { error: error.message });
  }
}

/**
 * A `POST` that needs `"confirm": true` and runs once at a time for each ticket. `run` gets the request body and
 * gives the reply; `after` runs when it ended, also when it failed.
 */
function confirmed({ what, run, after }) {
  /** The tickets whose request runs now. */
  const running = new Set();
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const body = (await readBody(req)) ?? {};
      if (body.confirm !== true) {
        reply(res, 400, { error: `Confirm the ${what} first: send "confirm": true.` });
        return;
      }
      const n = Number(body.n);
      if (running.has(n)) {
        reply(res, 409, { error: 'This request still runs.' });
        return;
      }
      running.add(n);
      try {
        reply(res, 200, await run(body));
      } finally {
        running.delete(n);
        after?.();
      }
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

/**
 * `POST /ticket/edit` takes `{ key, n, edit, updatedAt, confirm }`. `saved` runs after the writes, also when one
 * failed, and no reply waits for it.
 */
function ticketEdit({ root, exec, changed, saved }) {
  const run = async ({ key, n, edit, updatedAt }) => {
    const done = await editTicket({ root, key, n, edit, updatedAt, exec });
    changed?.();
    return done;
  };
  return confirmed({ what: 'edit', run, after: () => void saved?.() });
}

/** `POST /ticket/fix` takes `{ key, n, confirm }` and gives `{ body }`, a proposed ticket text. It saves nothing. */
function ticketFix({ root, exec, spawn, home }) {
  const run = async ({ key, n }) => fixTicket({ root, key, n, exec, spawn, home });
  return confirmed({ what: 'fix', run });
}

/** The most characters of a file the page gets. */
const FILE_MAX = 100_000;

/** `GET /health-file?id=`: the file that the check `id` names. The registry gives the path, not the page. */
async function healthFile({ root, health }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a file.' });
    return;
  }
  try {
    const found = await health();
    const file = found?.checks.find((c) => c.id === url.searchParams.get('id'))?.fix?.open;
    const full = file ? path.resolve(root, file) : '';
    if (!full.startsWith(`${path.resolve(root)}${path.sep}`)) {
      reply(res, 404, { error: 'This check has no file.' });
      return;
    }
    const text = await readFile(full, 'utf8');
    reply(res, 200, { file, text: text.slice(0, FILE_MAX) });
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

/** `GET /agent-file?role=`: the definition file of the role `role`. The roster gives the path, not the page. */
async function agentFile({ root }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a file.' });
    return;
  }
  try {
    const file = definitions(root).find((d) => d.role === url.searchParams.get('role'))?.file;
    if (!file) {
      reply(res, 404, { error: 'This role has no file.' });
      return;
    }
    const text = await readFile(path.join(root, file), 'utf8');
    reply(res, 200, { file, text: text.slice(0, FILE_MAX) });
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

/**
 * The chat routes, the lesson, plan and pipeline routes, `GET /ticket`, `POST /ticket/edit`, `POST /ticket/fix`,
 * `GET /health-file` and `GET /agent-file`. The handler returns true when it took the request. `spawn` runs the
 * retro and the fix; `home` holds the lessons for all repos; `saved` runs after a write of the pipeline or the tracker.
 * @param {{ root: string, exec?: import('./webui-control.mjs').Exec,
 *   orch: ReturnType<import('./webui-orch.mjs').orchestrators>, changed: () => void, saved: () => Promise<void>,
 *   health: () => Promise<import('../health/index.mjs').Health | null>, spawn?: Function, home?: string }} options
 */
export function pageRoutes({ root, exec = swarmExec(root), orch, health, changed, saved, spawn, home }) {
  const chat = chatRoutes(orch, changed, saved);
  const lessons = lessonRoutes({ root, home, spawn });
  const pipelines = pipelineRoutes({ root, saved });
  const plans = planRoutes({ root, home, exec, spawn, changed, saved });
  const posts = {
    '/ticket/edit': ticketEdit({ root, exec, changed, saved }),
    '/ticket/fix': ticketFix({ root, exec, spawn, home }),
  };
  const reads = {
    '/ticket': async (request) => ticket({ root, exec, home }, request),
    '/health-file': async (request) => healthFile({ root, health }, request),
    '/agent-file': async (request) => agentFile({ root }, request),
    '/insights': (request) => insightsRoute({ root }, request),
  };
  return (req, res, url) => {
    if (req.method === 'GET' && Object.hasOwn(reads, url.pathname)) {
      void reads[url.pathname]({ req, res, url });
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void posts[url.pathname](req, res);
      return true;
    }
    return pipelines(req, res, url) || plans(req, res, url) || lessons(req, res, url) || chat(req, res, url);
  };
}
