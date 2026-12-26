import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { configOf } from '../../health/registry/shared.mjs';
import { shotPlaceholders } from '../../health/ui-check/ui-check.mjs';
import { knownUnits } from '../../runner/interface-files.mjs';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { estimate, warnings } from './webui-draft-hints.mjs';
import { checkingOf, saveChecks, startApproval } from './webui-checks.mjs';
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
  editDraft,
  fix,
  listSessions,
  loadSession,
  mergedDraft,
  readingOf,
  reopen,
  restore,
  trashSession,
  untrashSession,
} from './webui-plan.mjs';
import { cascading, declineCascade, offerCascade, renewOffer, runCascade, settleOffer } from './webui-plan-cascade.mjs';
import { sayShows } from './webui-plan-shows.mjs';
import { ticketsTurn } from './webui-plan-tickets.mjs';
import { askQuestion } from './webui-plan-question.mjs';
import { questionsOf, revisionsFor, scopeState, signedMap, staleOf } from './webui-revisions.mjs';

const shown = (session) =>
  session && Array.isArray(session.decisions) && session.signatures === undefined
    ? { ...session, ...revisionsFor(session) }
    : session;

function withScreens(session, home, root) {
  if (!Array.isArray(session.decisions)) {
    return session;
  }
  const shot = shotPlaceholders(configOf(root)?.swarm?.shot);
  return {
    ...shown(session),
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
    publishing: publishingNow(session.id),
    stale: staleOf(session),
  };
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

const STILL = 'The plan is still updating: wait for the strip to finish.';
const idle = (body) => {
  if (cascading(body?.id)) {
    throw Object.assign(new Error(STILL), { status: 409 });
  }
};

async function post(req, res, run) {
  try {
    guard(req);
    reply(res, 200, await run(await readBody(req)));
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
        const { revisions: _revisions, ...rest } = s;
        return Object.assign(rest, { signoff, scopeState: scopeState(s) }, gateFields(s, home));
      });
      reply(res, 200, { sessions });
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

const MOCKUP_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:";

function serveMockup({ home }, { req, res, url }) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read a mockup.' });
    return;
  }
  const png = url.pathname.endsWith('.png');
  try {
    const q = url.searchParams;
    const file = mockupFile({
      home,
      id: q.get('id'),
      screen: q.get('screen'),
      v: q.get('v'),
      kind: png ? 'png' : 'html',
      form: q.get('form') || undefined,
    });
    if (!file) {
      reply(res, 404, { error: 'No such mockup.' });
      return;
    }
    const headers = { 'content-type': png ? 'image/png' : 'text/html; charset=utf-8', 'cache-control': 'no-store' };
    if (!png) {
      headers['content-security-policy'] = MOCKUP_CSP;
    }
    res.writeHead(200, headers);
    res.end(readFileSync(file));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

export function planRoutes({ root, home = homedir(), exec, spawn = nodeSpawn, changed, saved }) {
  const cascade = { home, root, spawn, changed };
  const posts = {
    ...draftPosts({ root, home, exec, saved, changed }),
    '/plan': async (body) => createSession({ home, root, idea: body?.idea, issue: body?.issue, spawn }),
    '/plan/answer': async (body) => {
      idle(body);
      if (typeof body?.reopen === 'string') {
        return reopen({ home, id: body?.id, decision: body.reopen });
      }
      const out = await answer({ home, id: body?.id, answers: body?.answers, spawn });
      if (!out.error) {
        offerCascade(cascade, { id: out.id, from: 'interview', what: answeredOf(out, body?.answers) });
      }
      return out;
    },
    '/plan/change': async (body) => {
      idle(body);
      await change({ home, id: body?.id, comment: body?.comment, ticket: body?.ticket ?? null, spawn });
      settleOffer(cascade, { id: body.id });
      return hintsOf(loadSession({ home, id: body.id }), { root, home });
    },
    '/plan/question': async (body) => {
      idle(body);
      await askQuestion({ home, id: body?.id, question: body?.question, rev: body?.rev ?? null, spawn });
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
  const mockupPosts = {
    '/plan/mockup': async (body) => {
      const session = loadSession({ home, id: body?.id });
      if (!session) {
        throw Object.assign(new Error('No such session.'), { status: 404 });
      }
      const all = screensFor(session);
      const screens = body?.screen
        ? all.filter((s) => (s.name ?? s.id) === body.screen)
        : body?.undrawn
          ? undrawnOf({ home, session })
          : all;
      if (body?.screen && screens.length === 0) {
        screens.push({ name: body.screen, ...body });
      }
      const ctx = { home, root, spawn };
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
  };
  mockupPosts['/plan/approve'] = async (body) => {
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
      void runCascade(cascade, { id: body?.id });
    } else {
      declineCascade({ home, id: body?.id });
    }
    return hintsOf(loadSession({ home, id: body?.id }), { root, home });
  };
  mockupPosts['/plan/impact'] = async (body) => {
    idle(body);
    const impact = await impactTurn({ home, root, spawn }, { id: body?.id, ask: body?.ask });
    offerCascade(cascade, { id: body?.id, from: 'lens', what: body?.ask });
    return { impact };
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
    const mockup = await mockupTurn({ home, root, spawn }, { id: body.id, screen });
    return { mockup, screen };
  };
  return (req, res, url) => {
    if (req.method === 'POST' && Object.hasOwn(mockupPosts, url.pathname)) {
      void post(req, res, async (body) => {
        const out = await mockupPosts[url.pathname](body);
        changed?.();
        return out;
      });
      return true;
    }
    if (req.method === 'GET' && (url.pathname === '/plan/mockup' || url.pathname === '/plan/mockup.png')) {
      serveMockup({ home }, { req, res, url });
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(reads, url.pathname)) {
      void post(req, res, async (body) => reads[url.pathname](body));
      return true;
    }
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, async (body) => {
        const session = await posts[url.pathname](body);
        changed?.();
        return shown(session);
      });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan/compare') {
      compareRoute({ home }, { req, res, url });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/plan') {
      read({ root, home }, { req, res, url });
      return true;
    }
    return false;
  };
}
