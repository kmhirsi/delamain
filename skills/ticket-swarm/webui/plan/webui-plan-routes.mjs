import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { configOf } from '../../health/registry/shared.mjs';
import { shotPlaceholders } from '../../health/ui-check/ui-check.mjs';
import { knownUnits } from '../../runner/interface-files.mjs';
import { BODY_MAX } from '../pet/pet-input.mjs';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { estimate, warnings } from './webui-draft-hints.mjs';
import { checkingOf, saveChecks, startApproval, takeBackApproval } from './webui-checks.mjs';
import { draftPosts, publishingNow } from './webui-draft-routes.mjs';
import { landedOf } from '../insights/webui-insights.mjs';
import { listLessons } from '../insights/webui-lessons.mjs';
import { choose, impactRunning, impactTurn, lastImpactCost, signOff, withTicketFiles } from './webui-impact.mjs';
import { dropMapTicket, mapTickets } from './webui-map-tickets.mjs';
import { mockupColours } from './webui-mockup-colours.mjs';
import {
  drawTakes,
  estimateTakes,
  foldTakes,
  mockupFile,
  mockupPicture,
  mockupsOf,
  mockupTurn,
  restoreMockup,
  screenOf,
  screensFor,
  stopMockup,
  undrawnOf,
} from './webui-mockups.mjs';
import {
  addScreen,
  answer,
  approveScope,
  change,
  compareRevisions,
  createSession,
  newPlanId,
  editDraft,
  fix,
  listSessions,
  loadSession,
  mergedDraft,
  readingOf,
  reopen,
  restore,
  setPlanner,
  trashSession,
  untrashSession,
} from './webui-plan.mjs';
import {
  cascadeNow,
  cascading,
  declineCascade,
  offerCascade,
  renewOffer,
  runCascade,
  settleOffer,
} from './webui-plan-cascade.mjs';
import { sayShows } from './webui-plan-shows.mjs';
import { ticketsTurn } from './webui-plan-tickets.mjs';
import { ID } from './webui-plan-turn.mjs';
import { attachedOf } from './webui-plan-attach.mjs';
import { plannerOf } from './webui-plan-planner.mjs';
import { askQuestion, waitingQuestions } from './webui-plan-question.mjs';
import { freshViews, heldTurns, viewsFor } from './webui-plan-hold.mjs';
import { mapNow } from '../codebase/webui-codebase-map.mjs';
import { viewsOf } from './webui-plan-views.mjs';
import { questionsOf, revisionsFor, scopeState, signedMap, staleOf } from './webui-revisions.mjs';

const shown = (session) =>
  session && Array.isArray(session.decisions) && session.signatures === undefined
    ? { ...session, ...revisionsFor(session) }
    : session;

export function withScreens(session, home, root) {
  if (!Array.isArray(session.decisions)) {
    return session;
  }
  const shot = shotPlaceholders(configOf(root)?.swarm?.shot);
  const whole = {
    ...shown(session),
    cascade: cascadeNow(session),
    impact: withTicketFiles(session.impact, session.draft?.tickets),
    screens: screensFor(session),
    mockups: mockupsOf({ home, session }).map((m) => Object.assign({}, m, checkingOf(session, m.screen))),
    mapTickets: session.draft
      ? mapTickets(session.impact, session.draft.tickets, session.mapDropped, mockupColours({ home, session }))
      : [],
    uiCheck: { ready: shot.ready, missing: shot.missing },
    impactRunning: impactRunning(session.id),
    impactCost: session.impact ? null : lastImpactCost(root),
    reading: readingOf(session.id),
    asked: waitingQuestions(session.id),
    planner: plannerOf({ ...session, root }),
    publishing: publishingNow(session.id),
    stale: staleOf(session),
  };
  const { heldTurns: _turns, heldError: _error, oldViews: _old, ...seen } = whole;
  return { ...seen, views: session.published ? null : viewsFor(whole, viewsOf(root)) };
}

function gateFields(session, home) {
  if (session.published || !session.draft || session.state !== 'done' || !Array.isArray(session.decisions)) {
    return {};
  }
  const mockups = mockupsOf({ home, session }).map((m) =>
    Object.assign(
      {
        screen: m.screen,
        approved: m.approved,
        takes: m.takes,
        versions: m.versions.map(({ version }) => ({ version })),
      },
      checkingOf(session, m.screen),
    ),
  );
  return { screens: screensFor(session), mockups };
}

function hintsOf(session, { root, home }) {
  if (!session.draft) {
    return withScreens(session, home, root);
  }
  const lessons = listLessons({ root, home });
  const units = knownUnits(root);
  const tickets = (session.draft.tickets ?? []).map((t) => Object.assign(t, { warnings: warnings(t, lessons, units) }));
  const hinted = { ...session, draft: { ...session.draft, tickets }, estimate: estimate(tickets, landedOf(root)) };
  return withScreens(hinted, home, root);
}

const answeredOf = ({ decisions }, answers) =>
  questionsOf(decisions, Array.isArray(answers) ? answers.map((one) => one.id) : Object.keys(answers ?? {}));

function idOf(body) {
  if (typeof body?.id !== 'string' || !ID.test(body.id)) {
    throw Object.assign(new Error('Name the session.'), { status: 400 });
  }
  return body.id;
}

const STILL = 'The plan is still updating: wait for the strip to finish.';
const idle = (body) => {
  if (cascading(body?.id)) {
    throw Object.assign(new Error(STILL), { status: 409 });
  }
};

const BIG = new Set(['/plan', '/plan/answer', '/plan/question', '/plan/change', '/plan/impact', '/plan/mockup']);

async function post(req, res, run) {
  try {
    guard(req);
    const { pathname } = new URL(req.url, 'http://page');
    const body = await (BIG.has(pathname) ? readBody(req, BODY_MAX) : readBody(req));
    reply(res, 200, await run(body));
  } catch (error) {
    const { parent, created, errors } = error;
    reply(res, error.status ?? 500, { error: error.message, parent, created, errors });
  }
}

function read({ root, home }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a plan.' });
    return;
  }
  try {
    const id = url.searchParams.get('id');
    if (!id) {
      const sessions = listSessions({ home, root }).map((s) => {
        const signoff = signedMap(s);
        const { revisions: _revisions, heldTurns: _turns, ...rest } = s;
        return Object.assign(rest, { signoff, scopeState: scopeState(s) }, gateFields(s, home));
      });
      reply(res, 200, { sessions, planner: plannerOf({ root }) });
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

function compareRoute({ home }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a plan.' });
    return;
  }
  try {
    const q = url.searchParams;
    reply(res, 200, compareRevisions({ home, id: q.get('id'), rev: q.get('rev'), to: q.get('to') }));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

const BEGUN_MS = 60;

const MOCKUP_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:";

function servePicture({ home, render }, { res, q }) {
  const found = mockupPicture({
    home,
    id: q.get('id'),
    screen: q.get('screen'),
    v: q.get('v'),
    form: q.get('form') || undefined,
    render,
  });
  if (!found) {
    reply(res, 404, { error: 'No such mockup.' });
  } else if (found.file) {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(readFileSync(found.file));
  } else {
    reply(res, found.making ? 202 : 500, found);
  }
}

function serveMockup({ home, render }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a mockup.' });
    return;
  }
  try {
    const q = url.searchParams;
    if (url.pathname.endsWith('.png')) {
      servePicture({ home, render }, { res, q });
      return;
    }
    const file = mockupFile({
      home,
      id: q.get('id'),
      screen: q.get('screen'),
      v: q.get('v'),
    });
    if (!file) {
      reply(res, 404, { error: 'No such mockup.' });
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': MOCKUP_CSP,
    });
    res.end(readFileSync(file));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

const openPlan = (home, id) => {
  const session = loadSession({ home, id });
  if (!session) {
    throw Object.assign(new Error('No such session.'), { status: 404 });
  }
  return session;
};

export function planRoutes({ root, home = homedir(), exec, spawn = nodeSpawn, changed, saved, render }) {
  const views = viewsOf(root);
  const cascade = { home, root, spawn, changed };
  const attached = async (body) => attachedOf({ root, home, id: idOf(body) }, body);
  const posts = {
    ...draftPosts({ root, home, exec, saved, changed }),
    '/plan': async (body) => {
      const { idea, issue, model, effort } = body ?? {};
      const id = newPlanId();
      const files = await attachedOf({ root, home, id }, body);
      const made = createSession({ home, root, id, idea, issue, model, effort, ...files, spawn });
      const session = loadSession({ home, id });
      if (session) {
        void held.begin(session).catch(() => null);
      }
      return made;
    },
    '/plan/planner': async (body) => {
      const session = setPlanner({ home, id: body?.id, model: body?.model, effort: body?.effort });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/answer': async (body) => {
      idle(body);
      if (typeof body?.reopen === 'string') {
        return reopen({ home, id: body?.id, decision: body.reopen });
      }
      const files = Object.entries(body?.attached ?? {}).map(async ([key, one]) => [
        key,
        await attachedOf({ root, home, id: idOf(body) }, one),
      ]);
      const given = Object.fromEntries(await Promise.all(files));
      const out = await answer({ home, id: body?.id, answers: body?.answers, attached: given, spawn });
      if (!out.error) {
        offerCascade(cascade, { id: out.id, from: 'interview', what: answeredOf(out, body?.answers) });
      }
      return out;
    },
    '/plan/change': async (body) => {
      idle(body);
      const given = await attached(body);
      await change({ home, id: body?.id, comment: body?.comment, ticket: body?.ticket ?? null, ...given, spawn });
      settleOffer(cascade, { id: body.id });
      return hintsOf(loadSession({ home, id: body.id }), { root, home });
    },
    '/plan/question': async (body) => {
      idle(body);
      const { id, question, rev = null, about = null } = body ?? {};
      await askQuestion({ home, id, question, rev, about, ...(await attached(body)), spawn });
      const session = loadSession({ home, id: body?.id });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/fix': async (body) => {
      idle(body);
      const session = await fix({ home, root, id: body?.id, ticket: body?.ticket ?? null, spawn });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/restore': async (body) => {
      idle(body);
      restore({ home, id: body?.id, rev: body?.rev, part: body?.part, undo: body?.undo });
      settleOffer(cascade, { id: body.id });
      const session = loadSession({ home, id: body.id });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/delete': async (body) => trashSession({ home, id: body?.id }),
    '/plan/undelete': async (body) => untrashSession({ home, id: body?.id }),
    '/plan/edit': async (body) => {
      idle(body);
      const { id, ticket, edit, drop, undo, keep, discard } = body ?? {};
      return hintsOf(await editDraft({ home, id, ticket, edit, drop, undo, keep, discard }), { root, home });
    },
  };
  const reads = {
    '/plan/mockup/estimate': async (body) => {
      const session = loadSession({ home, id: body?.id });
      if (!session) {
        throw Object.assign(new Error('No such session.'), { status: 404 });
      }
      return estimateTakes(session, String(body?.screen ?? ''), body?.n);
    },
    '/ticket/warnings': async (body) => ({
      warnings: warnings(
        { title: body?.title, body: body?.body, model: body?.model, unit: body?.unit },
        listLessons({ root, home }),
        knownUnits(root),
      ),
    }),
  };
  const turns = {
    '/plan/mockup': async (body, given) => {
      const session = openPlan(home, body?.id);
      const all = screensFor(session);
      const screens = body?.screen
        ? all.filter((s) => (s.name ?? s.id) === body.screen)
        : body?.undrawn
          ? undrawnOf({ home, session })
          : all;
      if (body?.screen && screens.length === 0) {
        screens.push({ name: body.screen, ...body });
      }
      const ctx = { home, root, spawn, ...given };
      if (body?.screen && Array.isArray(body?.takes)) {
        const drawn = await drawTakes(ctx, {
          id: body.id,
          screen: screens[0],
          takes: body.takes,
          from: body.from ?? null,
          ask: body.ask,
          progress: changed,
        });
        return { ...drawn, session: hintsOf(loadSession({ home, id: body.id }), { root, home }) };
      }
      if (body?.screen && body?.from && !body?.take) {
        const branch = { takes: [{}], from: body.from, ask: body.ask, progress: changed, apart: false };
        const drawn = await drawTakes(ctx, { id: body.id, screen: screens[0], ...branch });
        return { ...drawn, session: hintsOf(loadSession({ home, id: body.id }), { root, home }) };
      }
      const mockups = await Promise.all(
        screens.map((screen) =>
          mockupTurn(ctx, {
            id: body.id,
            screen,
            ask: body?.ask,
            ...(body?.screen ? { take: body?.take, from: body?.from } : {}),
          }),
        ),
      );
      return { mockups };
    },
    '/plan/impact': async (body, given) => {
      const impact = await impactTurn(
        { home, root, spawn, ...given },
        { id: body.id, ask: body.ask, lens: body.lens ?? null },
      );
      offerCascade(cascade, { id: body.id, from: 'lens', what: body.ask });
      return { impact };
    },
    '/plan/cascade': async (body) => {
      const session = openPlan(home, body.id);
      if (session.cascade?.lenses) {
        await freshViews(cascade, session);
      }
      void runCascade(cascade, { id: body.id });
      return {};
    },
  };
  const held = heldTurns({ home, root, views, turns, changed });
  const mockupPosts = {
    '/plan/mockup': async (body) => {
      openPlan(home, body?.id);
      return held.run('/plan/mockup', body, await attached(body));
    },
    '/plan/views': async (body) => {
      const act = ['update', 'old'].find((one) => one === body?.act);
      if (!act) {
        throw Object.assign(new Error('Say what to do with the views.'), { status: 400 });
      }
      held.act(withScreens(openPlan(home, body?.id), home, root), act);
      return hintsOf(openPlan(home, body.id), { root, home });
    },
  };
  mockupPosts['/plan/approve'] = async (body) => {
    if (body?.on === false) {
      const session = takeBackApproval({ home, id: body.id, screen: body.screen, version: body.version });
      return { session: hintsOf(session, { root, home }) };
    }
    const { written } = startApproval({
      home,
      root,
      id: body?.id,
      screen: body?.screen,
      version: body?.version,
      spawn,
    });
    written.catch(() => null);
    return { session: hintsOf(loadSession({ home, id: body.id }), { root, home }) };
  };
  mockupPosts['/plan/mockup/restore'] = async (body) => {
    const out = restoreMockup({ home, id: body?.id, screen: body?.screen, v: body?.v });
    return { ...out, session: hintsOf(loadSession({ home, id: body.id }), { root, home }) };
  };
  mockupPosts['/plan/mockup/fold'] = async (body) => {
    const { id, screen, take, folded, keep } = body ?? {};
    const out = foldTakes({ home, id, screen, take, folded: folded !== false, keep });
    return { ...out, session: hintsOf(loadSession({ home, id }), { root, home }) };
  };
  mockupPosts['/plan/mockup/stop'] = async (body) => stopMockup({ id: body?.id, screen: body?.screen });
  mockupPosts['/plan/cascade'] = async (body) => {
    if (body?.accept === true) {
      openPlan(home, body.id);
      await held.run('/plan/cascade', { id: body.id, accept: true });
    } else {
      declineCascade({ home, id: body?.id });
    }
    return hintsOf(loadSession({ home, id: body?.id }), { root, home });
  };
  mockupPosts['/plan/impact'] = async (body) => {
    idle(body);
    return held.run('/plan/impact', { ...body, id: idOf(body) }, await attached(body));
  };
  mockupPosts['/plan/scope'] = async (body) => {
    idle(body);
    const session = approveScope({ home, id: body?.id, on: body?.on !== false });
    return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
  };
  mockupPosts['/plan/shows'] = async (body) => {
    idle(body);
    const session = sayShows({ home, id: body?.id, shows: body?.shows });
    return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
  };
  mockupPosts['/plan/tickets'] = async (body) => {
    idle(body);
    const session = await ticketsTurn({ home, id: body?.id, spawn });
    return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
  };
  mockupPosts['/plan/signoff'] = async (body) => {
    const session = signOff({ home, id: body?.id, lens: body?.lens, on: body?.on !== false });
    return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
  };
  mockupPosts['/plan/map-ticket'] = async (body) =>
    hintsOf(dropMapTicket({ home, id: body?.id, ticket: body?.ticket, drop: body?.drop !== false }), { root, home });
  mockupPosts['/plan/choose'] = async (body) => {
    choose({ home, id: body?.id, decision: body?.decision, option: body?.option });
    renewOffer(cascade, { id: body.id, from: 'choice', what: body.option });
    return hintsOf(loadSession({ home, id: body.id }), { root, home });
  };
  mockupPosts['/plan/checks'] = async (body) => {
    const out = saveChecks({ home, id: body?.id, screen: body?.screen, checks: body?.checks });
    if (out.errors) {
      throw Object.assign(new Error(`The checks do not validate: ${out.errors.join('; ')}.`), {
        status: 422,
        errors: out.errors,
      });
    }
    return out;
  };
  mockupPosts['/plan/screen'] = async (body) => {
    const screen = screenOf(body?.screen);
    if (!screen || !body?.screen?.title) {
      throw Object.assign(new Error('Name the screen with a title.'), { status: 400 });
    }
    addScreen({ home, id: body?.id, screen });
    const { mockups, ...rest } = await held.run('/plan/mockup', { id: body.id, screen: screen.id });
    return { mockup: mockups?.[0] ?? null, screen, ...rest };
  };
  const told = async (work) => {
    const begun = setTimeout(() => changed?.(), BEGUN_MS);
    try {
      return await work;
    } finally {
      clearTimeout(begun);
      changed?.();
    }
  };
  return (req, res, url) => {
    if (req.method === 'POST' && Object.hasOwn(mockupPosts, url.pathname)) {
      void post(req, res, async (body) => told(mockupPosts[url.pathname](body)));
      return true;
    }
    if (req.method === 'GET' && (url.pathname === '/plan/mockup' || url.pathname === '/plan/mockup.png')) {
      serveMockup({ home, render }, { req, res, url });
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(reads, url.pathname)) {
      void post(req, res, async (body) => reads[url.pathname](body));
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, async (body) => {
        const session = await told(posts[url.pathname](body));
        return shown(session);
      });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan/compare') {
      compareRoute({ home }, { req, res, url });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan/views/map') {
      const mine = ownHost(req);
      reply(res, mine ? 200 : 403, mine ? { diff: mapNow(root).diff } : { error: 'Only the Web UI can read the map.' });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan') {
      read({ root, home }, { req, res, url });
      return true;
    }
    return false;
  };
}
