// The plan routes of the Web UI (SPEC 5.5): `POST /plan`, `POST /plan/answer`, `POST /plan/edit`, `POST /plan/change`,
// `POST /plan/fix`, `POST /plan/restore`, `GET /plan?id=`, `GET /plan/compare` and the tracker
// writes of `webui-draft-routes.mjs`.
import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { configOf } from '../../health/registry/shared.mjs';
import { shotPlaceholders } from '../../health/ui-check/ui-check.mjs';
import { knownUnits } from '../../runner/interface-files.mjs';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';
import { estimate, warnings } from './webui-draft-hints.mjs';
import { approve, saveChecks } from './webui-checks.mjs';
import { draftPosts } from './webui-draft-routes.mjs';
import { landedOf } from '../insights/webui-insights.mjs';
import { listLessons } from '../insights/webui-lessons.mjs';
import { choose, impactRunning, impactTurn, signOff } from './webui-impact.mjs';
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
  change,
  compareRevisions,
  createSession,
  editDraft,
  fix,
  listSessions,
  loadSession,
  mergedDraft,
  reopen,
  restore,
} from './webui-plan.mjs';
import { askQuestion } from './webui-plan-question.mjs';
import { revisionsFor, signedMap } from './webui-revisions.mjs';

/**
 * The session as the page reads it: its revisions without their snapshots, `signoff` as booleans and `signatures`
 * (SPEC 5.12). A session shown already stays as it is.
 */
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
    screens: screensFor(session),
    mockups: mockupsOf({ home, session }),
    mapTickets: session.draft
      ? mapTickets(session.impact, session.draft.tickets, session.mapDropped, mockupColours({ home, session }))
      : [],
    uiCheck: { ready: shot.ready, missing: shot.missing },
    impactRunning: impactRunning(session.id),
  };
}

/** The session with its screens and mockups (SPEC 5.12), and the hints of its draft (SPEC 5.5). */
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

async function post(req, res, run) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    reply(res, 200, await run(await readBody(req)));
  } catch (error) {
    const { parent, created, errors } = error;
    reply(res, error.status ?? 500, { error: error.message, parent, created, errors });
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
      const sessions = listSessions({ home, root }).map((s) => {
        const signoff = signedMap(s);
        const { revisions: _revisions, ...rest } = s;
        return Object.assign(rest, { signoff });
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

/** `GET /plan/compare?id=&rev=&to=`: revision `rev` compared, part by part, with `to` or the plan as it stands. */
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

/** `GET /plan/mockup?id=&screen=&v=` (the HTML, under a CSP with no network) and `GET /plan/mockup.png`. */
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

/**
 * The plan routes. The handler returns true when it took the request; `changed` runs after a change.
 * `POST /plan/answer` takes `{ id, answers }`, or `{ id, reopen }` to open a settled decision again.
 * `POST /plan/edit` takes `{ id, ticket, edit?, drop?: true, undo?: true, keep?: true, discard?: true }`; it runs no
 * turn. `POST /plan/fix` takes `{ id, ticket? }`: one turn suggests a fix of the warnings of that ticket, or of all.
 * `POST /plan/change` takes `{ id, comment, ticket? }`: one turn rewrites that ticket, or the whole draft.
 * `POST /plan/mockup` takes `{ id, screen?, ask? }`: one designer turn for that screen, or for all; a drawn screen
 * continues the take of its newest version. With a screen it also takes `{ take, ask, from? }` (the next version of
 * take `take`, from its newest or from version `from`), `{ from, ask }` (a new take that branches from version
 * `from`) or `{ takes: [{ hint }], from, ask? }` (one to three new takes, one turn each, one after the other, from
 * version `from` or, with none, from the spec alone). `POST /plan/mockup/fold` takes `{ id, screen, take, folded }`
 * or `{ id, screen, keep }` (fold every other take) and runs no turn. `POST /plan/mockup/stop` takes `{ id, screen }`:
 * it stops the turn that draws it, which costs what it used so far. `POST /plan/mockup/estimate` takes
 * `{ id, screen, n }` and replies `{ turns, meanUsd, usd }`; it writes nothing. `POST /plan/mockup/restore` takes
 * `{ id, screen, v }`: version `v` is copied forward as the next version of its take, with no turn; it replies
 * `{ version, parent, take, session }`.
 * `POST /plan/screen` takes `{ id, screen }`: it adds the screen (title, view, width, theme, fixture, exists) and starts
 * one designer turn.
 * `POST /plan/approve` takes `{ id, screen, version }`: it approves and a designer turn writes the checks.
 * `POST /plan/impact` takes `{ id, ask? }`: one planner turn writes the impact (story, places, files, interfaces,
 * components, decisions) and code checks it. `POST /plan/signoff` takes `{ id, lens, on }` for the story, code or ui
 * lens. `POST /plan/choose` takes `{ id, decision, option }` for a decision of the impact. `POST /plan/map-ticket` takes
 * `{ id, ticket, drop }`: drop a map ticket of the plan (`drop` false keeps it again).
 * `POST /plan/checks` takes `{ id, screen, checks }`: it saves the list when it validates, else replies 422 with `errors`.
 * `GET /plan/mockup?id=&screen=&v=` and `GET /plan/mockup.png` serve a saved version.
 * `POST /plan/restore` takes `{ id, rev, part? }` (copy revision `rev`, or only its `part`, forward as a new revision)
 * or `{ id, undo }` (the parts that revision `undo` changed go back to the revision before it); it runs no turn.
 * `GET /plan/compare?id=&rev=&to=` compares revision `rev` with revision `to`, or with the plan as it stands.
 * `POST /plan/publish` takes `{ id, confirm }`; `POST /ticket/quick` takes `{ title, body, model, unit?, confirm }`.
 * `POST /ticket/warnings` takes `{ title, body, model, unit? }` and replies `{ warnings }`; it writes nothing.
 * `exec` runs the tracker writes; `saved` runs after them, also when one failed, and no reply waits for it.
 * @param {{ root: string, home?: string, exec: import('../server/webui-control.mjs').Exec, spawn?: Function,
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
    // A question about the History reads the plan and changes nothing of it; the reply is the session with it.
    '/plan/question': async (body) => {
      await askQuestion({ home, id: body?.id, question: body?.question, rev: body?.rev ?? null, spawn });
      const session = loadSession({ home, id: body?.id });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/fix': async (body) => {
      const session = await fix({ home, root, id: body?.id, ticket: body?.ticket ?? null, spawn });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/restore': async (body) => {
      const session = restore({ home, id: body?.id, rev: body?.rev, part: body?.part, undo: body?.undo });
      return hintsOf({ ...session, draft: mergedDraft(session) }, { root, home });
    },
    '/plan/edit': async (body) => {
      const { id, ticket, edit, drop, undo, keep, discard } = body ?? {};
      return hintsOf(await editDraft({ home, id, ticket, edit, drop, undo, keep, discard }), { root, home });
    },
  };
  // The reads that write nothing: no `changed` after them.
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
      // `undrawn` draws only the screens with no version and no turn, such as the mockups of new components.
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
    const out = await approve({ home, root, id: body?.id, screen: body?.screen, version: body?.version, spawn });
    return { ...out, session: hintsOf(loadSession({ home, id: body.id }), { root, home }) };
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
  mockupPosts['/plan/impact'] = async (body) => ({
    impact: await impactTurn({ home, root, spawn }, { id: body?.id, ask: body?.ask }),
  });
  mockupPosts['/plan/signoff'] = async (body) =>
    hintsOf(signOff({ home, id: body?.id, lens: body?.lens, on: body?.on !== false }), { root, home });
  mockupPosts['/plan/map-ticket'] = async (body) =>
    hintsOf(dropMapTicket({ home, id: body?.id, ticket: body?.ticket, drop: body?.drop !== false }), { root, home });
  mockupPosts['/plan/choose'] = async (body) =>
    hintsOf(choose({ home, id: body?.id, decision: body?.decision, option: body?.option }), { root, home });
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
