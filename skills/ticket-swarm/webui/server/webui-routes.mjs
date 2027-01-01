import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { acceptRules, pipelineSteps, probeRunner, reopenRule, reviewDoc, turnOnRule } from '../../health/index.mjs';
import { agentFileRoute } from '../agents/webui-agent-file.mjs';
import { agentNewRoute } from '../agents/webui-agent-new.mjs';
import { assistRoute } from '../agents/webui-assist.mjs';
import { chatRoutes } from '../orchestrators/webui-chat.mjs';
import { branchesRoute, codebaseRoute, coverageRoute } from '../codebase/webui-codebase.mjs';
import { gitRoutes } from '../git/git-routes.mjs';
import { codebaseChangesRoute } from '../codebase/webui-codebase-changes.mjs';
import { contractFileRoute, contractRoute, contractShots } from '../model/webui-contract.mjs';
import { codebaseMapRoute } from '../codebase/webui-codebase-map.mjs';
import { codebaseStoriesRoute } from '../codebase/webui-codebase-stories.mjs';
import { codebaseReviewRoute } from '../codebase/webui-codebase-review.mjs';
import { attackActRoute, attackAskRoute, attacksOf } from '../codebase/webui-codebase-attacks.mjs';
import { auditsRoute, settleFindingRoute } from '../codebase/webui-codebase-audits.mjs';
import { checklistRoute } from '../codebase/webui-codebase-checklist.mjs';
import { scanRoute } from '../codebase/webui-codebase-scans.mjs';
import { actOnThreatRoute, confirmThreatsRoute } from '../codebase/webui-codebase-threats.mjs';
import { codebaseRunsRead, codebaseRunsRoute, jobsRead, jobsStopRoute } from '../codebase/webui-codebase-runs.mjs';
import { contextDoc, contextDocs } from '../health/webui-docs.mjs';
import { designSpecRoutes } from './webui-design-spec.mjs';
import { editorRoutes } from '../editor/editor-routes.mjs';
import { passportModelRoute, passportRoute } from '../home/webui-passport.mjs';
import { passportMoreRoute } from '../home/webui-passport-size.mjs';
import {
  foldersRoute,
  hereRoute,
  openRoute,
  quitRoute,
  repoRoots,
  reposRoute,
  stopRoute,
} from '../home/webui-repos.mjs';
import { projectRoutes } from '../home/webui-projects.mjs';
import { setupRoutes } from '../setup/setup-routes.mjs';
import { swarmExec } from './webui-control.mjs';
import { guard, ownHost, readBody, reply } from './webui-http.mjs';
import { machinesRoutes } from '../machines/webui-machines-routes.mjs';
import { insightsOf, RANGES } from '../insights/webui-insights.mjs';
import { branchHealthRoute } from '../health/webui-branch-health.mjs';
import { journeyRoutes } from './webui-journeys.mjs';
import { lessonRoutes } from '../insights/webui-lesson-routes.mjs';
import { pipelineRoutes } from '../agents/webui-pipeline-routes.mjs';
import { petRoutes } from '../pet/pet-routes.mjs';
import { publishRoutes } from './webui-publish.mjs';
import { privateRoutes } from './webui-private.mjs';
import { repoActRoutes } from './webui-repo-acts.mjs';
import { planRoutes } from '../plan/webui-plan-routes.mjs';
import { proofRoutes } from './webui-proof-routes.mjs';
import { definitions } from '../model/webui-roster.mjs';
import { stepsRoute } from '../model/webui-steps.mjs';
import { editTicket, fixTicket, ticketDetail, uiCheckOf } from '../model/webui-ticket.mjs';
import { acceptShot, lastShotOf, waiveCheck } from './webui-ui-accept.mjs';
import { onTree } from './webui-tree.mjs';

const SCOPES = new Set(['repo', 'all']);

const own = (handler) => (request) => {
  if (ownHost(request.req)) {
    return handler(request);
  }
  reply(request.res, 403, { error: 'Only the Web UI address can read this.' });
  return null;
};

function insightsRoute({ root, home }, { res, url }) {
  const range = url.searchParams.get('range') ?? '7d';
  const scope = url.searchParams.get('scope') ?? 'repo';
  if (!Object.hasOwn(RANGES, range) || !SCOPES.has(scope)) {
    reply(res, 400, { error: 'The range is 24h, 7d, 30d or all, and the scope is repo or all.' });
    return;
  }
  const detail = Object.fromEntries(
    ['agent', 'feature', 'day'].flatMap((name) =>
      url.searchParams.has(name) ? [[name, url.searchParams.get(name)]] : [],
    ),
  );
  try {
    const roots = scope === 'all' ? repoRoots({ home, root }) : [root];
    reply(res, 200, insightsOf(roots, range, new Date(), detail));
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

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

function confirmed({ what, run, after }) {
  const running = new Set();
  return async (req, res) => {
    try {
      guard(req);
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

function ticketEdit({ root, exec, changed, saved }) {
  const run = async ({ key, n, edit, updatedAt }) => {
    const done = await editTicket({ root, key, n, edit, updatedAt, exec });
    changed?.();
    return done;
  };
  return confirmed({ what: 'edit', run, after: () => void saved?.() });
}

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

function ticketFix({ root, exec, spawn, home }) {
  const run = async ({ key, n }) => fixTicket({ root, key, n, exec, spawn, home });
  return confirmed({ what: 'fix', run });
}

const FILE_MAX = 100_000;

function stepsOf(root) {
  try {
    return pipelineSteps(root);
  } catch {
    return null;
  }
}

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

async function agentFile({ root }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a file.' });
    return;
  }
  try {
    const found = definitions(root).find((d) => d.role === url.searchParams.get('role'));
    if (!found) {
      reply(res, 404, { error: 'This role has no file.' });
      return;
    }
    const { file, full, bundled } = found;
    const text = await readFile(full, 'utf8');
    reply(res, 200, { file, bundled, text: text.slice(0, FILE_MAX) });
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

const probe = probeRunner();

async function healthProbe({ root, run = probe }, { req, res }) {
  try {
    guard(req);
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

async function healthReview({ root, saved, changed }, { req, res }) {
  try {
    guard(req);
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

async function healthAgain({ saved, changed }, { req, res }) {
  try {
    guard(req);
    await saved();
    changed();
    reply(res, 200, { ok: true });
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

const LINT_ACTS = {
  accept: (root, { ids, reason }) => acceptRules(root, ids, reason, new Date().toISOString().slice(0, 10)),
  reopen: (root, { ids }) => reopenRule(root, ids[0]),
  on: (root, { ids }) => turnOnRule(root, ids[0]),
};

async function healthLint({ root, saved, changed }, { req, res }) {
  try {
    guard(req);
    const body = (await readBody(req)) ?? {};
    const { act, ids } = body;
    if (!Object.hasOwn(LINT_ACTS, act) || !Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id)) {
      reply(res, 400, { error: 'Send an act (accept, reopen or on) and the ids of the rules.' });
      return;
    }
    LINT_ACTS[act](root, body);
    await saved(['lint-strict']);
    changed();
    reply(res, 200, { ok: true });
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

const RUN_CHECKS = new Set(['model-check']);

async function healthRun({ runHealth, changed }, { req, res }) {
  try {
    guard(req);
    const { provider, check } = (await readBody(req)) ?? {};
    if (typeof provider !== 'string' || !/^[\w-]+$/u.test(provider)) {
      reply(res, 400, { error: 'Send a provider.' });
      return;
    }
    if (!RUN_CHECKS.has(check)) {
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

const PARENT = /^\d+$/u;

export function startCheckRoute({ startChecks }) {
  return async ({ res, url }) => {
    const parent = url.searchParams.get('parent') ?? '';
    const provider = url.searchParams.get('provider') || undefined;
    if (!PARENT.test(parent)) {
      reply(res, 400, { error: 'Send the number of a parent issue.' });
      return;
    }
    if (!startChecks) {
      reply(res, 200, { checks: [] });
      return;
    }
    try {
      reply(res, 200, { checks: await startChecks(Number(parent), provider) });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

export function pageRoutes(options) {
  const {
    root,
    exec = swarmExec(root),
    orch,
    health,
    startChecks,
    changed,
    planned = changed,
    saved,
    spawn,
    home,
    reach,
    quit,
    journeysGit,
    journeysOwn,
    edited,
    privateRun,
    publishing,
    boards,
    healthNow,
  } = options;
  const chat = chatRoutes(orch, changed, saved);
  const lessons = lessonRoutes({ root, home, spawn });
  const pipelines = pipelineRoutes({ root, saved });
  const plans = planRoutes({ root, home, exec, spawn, changed: planned, saved });
  const proofs = proofRoutes({ root, spawn, changed });
  const design = designSpecRoutes({ root });
  const git = gitRoutes({
    root,
    home: home ?? homedir(),
    changed: () => {
      edited?.();
      changed();
    },
  });
  const pet = petRoutes({ root, home, spawn, git, boards, onEdit: edited, onPlan: planned, onAsks: changed });
  const editor = editorRoutes({ root, home: home ?? homedir(), spawn });
  const repoActs = repoActRoutes({ root, onChange: edited });
  const mine = privateRoutes({ root, run: privateRun, changed });
  const publish = publishRoutes({ root, publishing, changed });
  const setup = setupRoutes({ root, changed, saved, run: privateRun, health: healthNow });
  const machines = machinesRoutes({ root, home: home ?? homedir(), spawn });
  const journeys = journeyRoutes({
    root,
    spawn,
    changed,
    ...(journeysGit ? { git: journeysGit } : {}),
    ...(journeysOwn === undefined ? {} : { own: journeysOwn }),
  });
  const posts = {
    '/ticket/edit': ticketEdit({ root, exec, changed, saved }),
    '/ticket/ui-check/accept': uiAccept({ root, changed }),
    '/ticket/ui-check/waive': uiWaive({ root, changed }),
    '/ticket/fix': ticketFix({ root, exec, spawn, home }),
    '/agents/new': agentNewRoute({ root, changed }),
    '/agents/assist': assistRoute({ root, spawn }),
    '/agent-file': agentFileRoute({ root, changed }),
    '/codebase/map': codebaseMapRoute({ root }),
    '/codebase/stories': codebaseStoriesRoute({ root }),
    '/codebase/review': codebaseReviewRoute({ root }),
    '/codebase/runs': codebaseRunsRoute({ root }),
    '/codebase/coverage': coverageRoute({ root, changed }),
    '/codebase/threats/confirm': confirmThreatsRoute({ root, changed }),
    '/codebase/threats/act': actOnThreatRoute({ root, changed }),
    '/codebase/audits/act': settleFindingRoute({ root, changed }),
    '/codebase/attacks/ask': attackAskRoute({ root }),
    '/codebase/attacks/act': attackActRoute({ root, changed }),
    '/codebase/scans': scanRoute({ root, changed }),
    '/codebase/audits/checklist': checklistRoute({ home: home ?? homedir() }),
    '/design-spec': design.post,
    '/design-spec/write': design.write,
    '/passport/model': passportModelRoute({ root }),
    '/jobs/stop': jobsStopRoute({ root }),
    '/repo/commit': repoActs.commit,
    '/repo/checkout': repoActs.checkout,
    ...mine.posts,
    ...publish.posts,
    ...machines.posts,
    ...git.posts,
    '/setup': setup.post,
    '/clean': setup.cleanPost,
    ...projectRoutes({ home: home ?? homedir() }),
    '/repos/open': openRoute({ root, home: home ?? homedir(), spawn, reach }),
    '/repos/stop': stopRoute({ root, home: home ?? homedir() }),
    ...(quit ? { '/repos/quit': quitRoute({ root, home: home ?? homedir(), quit }) } : {}),
  };
  const reads = {
    '/ticket': async (request) => ticket({ root, exec, home }, request),
    '/ticket/steps': own(stepsRoute({ root })),
    '/contract': own(contractRoute({ root, boards })),
    '/contract/file': own(contractFileRoute({ root })),
    '/ticket/ui-check': (request) => uiCheckRoute({ root }, request),
    '/ticket/ui-image': async (request) => uiImageRoute({ root }, request),
    '/health': own(branchHealthRoute({ root, health })),
    '/start-check': own(startCheckRoute({ startChecks })),
    '/health-file': own(onTree(root, async (request) => healthFile({ root: request.tree.root, health }, request))),
    '/context-docs': own(onTree(root, (request) => docsRoute({ root: request.tree.root }, request))),
    '/agent-file': async (request) => agentFile({ root }, request),
    '/insights': own((request) => insightsRoute({ root, home: home ?? homedir() }, request)),
    '/codebase': own(codebaseRoute({ root })),
    '/codebase/audits': own(auditsRoute({ root, attacks: attacksOf })),
    '/codebase/changes': own(codebaseChangesRoute({ root })),
    '/codebase/runs': own(codebaseRunsRead({ root })),
    '/design-spec': own(design.read),
    '/design-spec/run': own(design.status),
    '/branches': own(branchesRoute({ root })),
    '/repo/commit': own(repoActs.offer),
    '/passport': own(passportRoute({ root })),
    '/passport/more': own(passportMoreRoute({ root })),
    '/jobs': own(jobsRead({ root })),
    '/setup': own(setup.read),
    '/clean': own(setup.clean),
    '/setup/draft': own(setup.draft),
    '/setup/boards': own(setup.boards),
    '/repos': own(reposRoute({ root, home: home ?? homedir() })),
    '/repos/here': own(hereRoute({ root })),
    '/repos/folders': own(foldersRoute({ root, home: home ?? homedir() })),
    ...Object.fromEntries(
      Object.entries({ ...mine.reads, ...publish.reads, ...machines.reads, ...git.reads }).map(([name, read]) => [
        name,
        own(read),
      ]),
    ),
  };
  const shots = contractShots({ root });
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
    if (req.method === 'POST' && url.pathname === '/health-again') {
      void healthAgain({ saved, changed }, { req, res });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/health-lint') {
      void healthLint({ root, saved, changed }, { req, res });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/health-run') {
      void healthRun(options, { req, res });
      return true;
    }
    const rest = [pet, editor, journeys, shots, proofs, pipelines, plans, lessons, chat];
    return rest.some((next) => next(req, res, url));
  };
  return Object.assign(handle, {
    close: async () => {
      pet.close();
      mine.close();
      publish.close();
      await Promise.all([git.close(), ...reading, editor.close()]);
    },
  });
}
