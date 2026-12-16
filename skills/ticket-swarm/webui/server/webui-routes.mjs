// The routes of the Web UI server that only its own address reads: the chats, the detail of a ticket, its edit
// and its fix, the file of a health check, the context docs, the definition file of an agent, the assistant
// of the Agents view, and the passport and the chat of the Home view.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { pipelineSteps, probeRunner, reviewDoc } from '../../health/index.mjs';
import { agentFileRoute } from '../agents/webui-agent-file.mjs';
import { agentNewRoute } from '../agents/webui-agent-new.mjs';
import { assistRoute } from '../agents/webui-assist.mjs';
import { chatRoutes } from '../orchestrators/webui-chat.mjs';
import { branchesRoute, codebaseRoute, coverageRoute } from '../codebase/webui-codebase.mjs';
import { codebaseMapRoute } from '../codebase/webui-codebase-map.mjs';
import { codebaseReviewRoute } from '../codebase/webui-codebase-review.mjs';
import { contextDoc, contextDocs } from '../health/webui-docs.mjs';
import { homeChatRoute } from '../home/webui-home-chat.mjs';
import { passportRoute } from '../home/webui-passport.mjs';
import { hereRoute, openRoute, quitRoute, reposRoute, stopRoute } from '../home/webui-repos.mjs';
import { swarmExec } from './webui-control.mjs';
import { guard, ownHost, readBody, reply } from './webui-http.mjs';
import { insightsOf, RANGES } from '../insights/webui-insights.mjs';
import { branchHealthRoute } from '../health/webui-branch-health.mjs';
import { journeyRoutes } from './webui-journeys.mjs';
import { lessonRoutes } from '../insights/webui-lesson-routes.mjs';
import { pipelineRoutes } from '../agents/webui-pipeline-routes.mjs';
import { planRoutes } from '../plan/webui-plan-routes.mjs';
import { proofRoutes } from './webui-proof-routes.mjs';
import { definitions } from '../model/webui-roster.mjs';
import { editTicket, fixTicket, ticketDetail, uiCheckOf } from '../model/webui-ticket.mjs';
import { acceptShot, lastShotOf, waiveCheck } from './webui-ui-accept.mjs';
import { onTree } from './webui-tree.mjs';

const SCOPES = new Set(['repo', 'all']);

/**
 * A `GET` route that only the Web UI's own address reads: a page of another host name that resolves to this
 * machine gets 403.
 */
const own = (handler) => (request) => {
  if (ownHost(request.req)) {
    return handler(request);
  }
  reply(request.res, 403, { error: 'Only the Web UI address can read this.' });
  return null;
};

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

/** `GET /ticket/ui-check?key=&n=[&round=]`: the last UI check of a ticket, or null before the first. */
function uiCheckRoute({ root }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a UI check.' });
    return;
  }
  const [key, n, round] = ['key', 'n', 'round'].map((name) => url.searchParams.get(name));
  if (
    (key !== null && !/^\w[\w-]*$/u.test(key)) ||
    !/^[1-9]\d{0,8}$/u.test(n ?? '') ||
    (round !== null && !/^[1-9]\d{0,5}$/u.test(round))
  ) {
    reply(res, 400, { error: 'The UI check needs a ticket number and a round number.' });
    return;
  }
  reply(
    res,
    200,
    uiCheckOf({ root, key: key ?? undefined, n: Number(n), round: round === null ? undefined : Number(round) }),
  );
}

/** `GET /ticket/ui-image?path=`: a PNG of the UI check, from the shots or the mockups folder only. */
async function uiImageRoute({ root }, { req, res, url }) {
  const rel = url.searchParams.get('path') ?? '';
  const file = path.resolve(root, rel);
  const inside = ['.claude/swarm/shots', 'docs/mockups'].some((dir) => {
    const from = path.relative(path.resolve(root, dir), file);
    return from !== '' && !from.startsWith('..') && !path.isAbsolute(from);
  });
  if (!ownHost(req) || !inside || !file.endsWith('.png')) {
    reply(res, 404, { error: 'No such image.' });
    return;
  }
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(bytes);
  } catch {
    reply(res, 404, { error: 'No such image.' });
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

/** `POST /ticket/ui-check/accept` takes `{ n, screen, confirm }`; `POST /ticket/ui-check/waive` adds `check`, `reason`. */
function uiAccept({ root, changed }) {
  const run = ({ n, screen }) => {
    const { parent, png } = lastShotOf({ root, n, screen });
    const done = acceptShot({ root, parent, screen, png });
    changed?.();
    return done;
  };
  return confirmed({ what: 'accept', run });
}

function uiWaive({ root, changed }) {
  const run = ({ n, screen, check, reason }) => {
    const { parent } = lastShotOf({ root, n, screen });
    const done = waiveCheck({ root, parent, screen, check, reason });
    changed?.();
    return done;
  };
  return confirmed({ what: 'waiver', run });
}

/** `POST /ticket/fix` takes `{ key, n, confirm }` and gives `{ body }`, a proposed ticket text. It saves nothing. */
function ticketFix({ root, exec, spawn, home }) {
  const run = async ({ key, n }) => fixTicket({ root, key, n, exec, spawn, home });
  return confirmed({ what: 'fix', run });
}

/** The most characters of a file the page gets. */
const FILE_MAX = 100_000;

/** The steps of the loaded pipeline; null when it cannot be loaded, so that the file itself shows. */
function stepsOf(root) {
  try {
    return pipelineSteps(root);
  } catch {
    return null;
  }
}

/**
 * `GET /health-file?id=`: the file that the check `id` names. The registry gives the path, not the page. The
 * pipeline check gets the steps of the loaded pipeline, which also has no file.
 */
async function healthFile({ root, health }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a file.' });
    return;
  }
  try {
    const found = await health();
    const id = url.searchParams.get('id');
    const file = found?.checks.find((c) => c.id === id)?.fix?.open;
    const steps = file && id === 'pipeline-file' ? stepsOf(root) : null;
    if (steps) {
      reply(res, 200, { file, text: steps.slice(0, FILE_MAX) });
      return;
    }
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

/** `GET /context-docs[?path=]`: the list of the context docs, or one of them. No other path is read. */
function docsRoute({ root }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a file.' });
    return;
  }
  const file = url.searchParams.get('path');
  try {
    if (file === null) {
      reply(res, 200, { docs: contextDocs(root) });
      return;
    }
    const doc = contextDoc(root, file);
    reply(res, doc ? 200 : 404, doc ?? { error: 'This path is not a context doc.' });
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

/** One probe run per key at a time: a second request for a running key joins it. */
const probe = probeRunner();

/**
 * `POST /health-probe` with `{ kind, id, hash, prompt, schema, provider?, skill? }`: the cached verdict of the key,
 * else a cheap read-only agent run in a child process. It answers when the run is done.
 */
async function healthProbe({ root, run = probe }, { req, res }) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const body = await readBody(req);
    const { kind, id, hash, prompt, schema, provider, skill } = body ?? {};
    if (![kind, id, hash, prompt].every((v) => typeof v === 'string' && v) || !schema || typeof schema !== 'object') {
      reply(res, 400, { error: 'Send a kind, an id, a hash, a prompt and a schema object.' });
      return;
    }
    reply(res, 200, await run({ root, kind, id, hash, prompt, schema, provider, skill }));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/** `POST /health-review` with `{ id }`: reviews the doc of that row now, and reads the health checks again. */
async function healthReview({ root, saved, changed }, { req, res }) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const { id } = (await readBody(req)) ?? {};
    if (typeof id !== 'string' || !id) {
      reply(res, 400, { error: 'Send the id of a check.' });
      return;
    }
    await reviewDoc({ root, id });
    await saved();
    changed();
    reply(res, 200, { ok: true });
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/** The checks `POST /health-run` can start. */
const RUN_CHECKS = new Set(['search-reachable', 'model-check']);

/** `POST /health-run` with `{ provider, check? }`: starts that check (the search probe by default) of the Provider. */
async function healthRun({ runHealth, changed }, { req, res }) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const { provider, check } = (await readBody(req)) ?? {};
    if (typeof provider !== 'string' || !/^[\w-]+$/u.test(provider)) {
      reply(res, 400, { error: 'Send a provider.' });
      return;
    }
    if (check !== undefined && !RUN_CHECKS.has(check)) {
      reply(res, 400, { error: 'Send a known check.' });
      return;
    }
    await runHealth(provider, check);
    changed();
    reply(res, 200, { ok: true });
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/**
 * The chat routes, the lesson, plan and pipeline routes, `GET /ticket`, `POST /ticket/edit`, `POST /ticket/fix`,
 * `POST /agents/new`, `POST /agents/assist`, `GET /health-file`, `POST /health-probe`, `POST /health-review`,
 * `POST /health-run`, `GET /health`, `GET /context-docs`, `GET /codebase`, `GET /branches`, `POST /codebase/map`, `POST /codebase/review`,
 * `POST /codebase/coverage`, `GET /passport`, `POST /home/chat`, `GET /repos`, `GET /repos/here`, `POST /repos/open`, `POST /repos/stop`, `POST /repos/quit`, `GET /journeys/...`, the proof routes, and `GET /agent-file` with `POST /agent-file`. The
 * handler returns true when it took the request. `spawn` runs the retro, the fix and the assistant of the Agents
 * view; `home` holds the lessons for all repos; `saved` reads the health checks again, after a write of the pipeline or the
 * tracker, or a review.
 * @param {{ root: string, exec?: import('./webui-control.mjs').Exec,
 *   orch: ReturnType<import('../orchestrators/webui-orch.mjs').orchestrators>, changed: () => void, saved: () => Promise<void>,
 *   runHealth: (provider: string, check?: string) => Promise<void>,
 *   health: () => Promise<import('../../health/index.mjs').Health | null>, spawn?: Function, home?: string,
 *   journeysGit?: (...args: string[]) => string }} options git in the checkout of the app, for the freshness of the
 *   journeys (tests)
 */
export function pageRoutes(options) {
  const { root, exec = swarmExec(root), orch, health, changed, saved, spawn, home, quit, journeysGit } = options;
  const chat = chatRoutes(orch, changed, saved);
  const lessons = lessonRoutes({ root, home, spawn });
  const pipelines = pipelineRoutes({ root, saved });
  const plans = planRoutes({ root, home, exec, spawn, changed, saved });
  const proofs = proofRoutes({ root, spawn, changed });
  const journeys = journeyRoutes({ root, spawn, changed, ...(journeysGit ? { git: journeysGit } : {}) });
  const posts = {
    '/ticket/edit': ticketEdit({ root, exec, changed, saved }),
    '/ticket/ui-check/accept': uiAccept({ root, changed }),
    '/ticket/ui-check/waive': uiWaive({ root, changed }),
    '/ticket/fix': ticketFix({ root, exec, spawn, home }),
    '/agents/new': agentNewRoute({ root, changed }),
    '/agents/assist': assistRoute({ root, spawn }),
    '/agent-file': agentFileRoute({ root, changed }),
    '/codebase/map': codebaseMapRoute({ root }),
    '/codebase/review': codebaseReviewRoute({ root }),
    '/codebase/coverage': coverageRoute({ root, changed }),
    '/home/chat': homeChatRoute({ root, spawn }),
    '/repos/open': openRoute({ root, home: home ?? homedir(), spawn }),
    '/repos/stop': stopRoute({ root, home: home ?? homedir() }),
    // Only a Web UI of the command line has a way to end itself.
    ...(quit ? { '/repos/quit': quitRoute({ root, home: home ?? homedir(), quit }) } : {}),
  };
  const reads = {
    '/ticket': async (request) => ticket({ root, exec, home }, request),
    '/ticket/ui-check': (request) => uiCheckRoute({ root }, request),
    '/ticket/ui-image': async (request) => uiImageRoute({ root }, request),
    // Health and Home read the branch the page views (SPEC 5.1): its tree, made without a checkout.
    '/health': own(branchHealthRoute({ root, health })),
    // `own` first: another host name makes no tree.
    '/health-file': own(onTree(root, async (request) => healthFile({ root: request.tree.root, health }, request))),
    '/context-docs': own(onTree(root, (request) => docsRoute({ root: request.tree.root }, request))),
    '/agent-file': async (request) => agentFile({ root }, request),
    '/insights': own((request) => insightsRoute({ root }, request)),
    '/codebase': own(codebaseRoute({ root })),
    '/branches': own(branchesRoute({ root })),
    '/passport': own(passportRoute({ root })),
    '/repos': own(reposRoute({ root, home: home ?? homedir() })),
    '/repos/here': own(hereRoute({ root })),
  };
  // A read may run git in `root` (the diff of `/ticket`, the snapshot of `/codebase`): `close` waits until the reads in
  // progress have ended, since on Windows a folder that a program runs in cannot be removed.
  const reading = new Set();
  const handle = (req, res, url) => {
    if (req.method === 'GET' && Object.hasOwn(reads, url.pathname)) {
      const ended = Promise.resolve(reads[url.pathname]({ req, res, url })).then(
        () => {},
        () => {},
      );
      reading.add(ended);
      void ended.then(() => reading.delete(ended));
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void posts[url.pathname](req, res);
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/health-probe') {
      void healthProbe({ root }, { req, res });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/health-review') {
      void healthReview({ root, saved, changed }, { req, res });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/health-run') {
      void healthRun(options, { req, res });
      return true;
    }
    const rest = [journeys, proofs, pipelines, plans, lessons, chat];
    return rest.some((next) => next(req, res, url));
  };
  return Object.assign(handle, {
    close: async () => {
      await Promise.all(reading);
    },
  });
}
