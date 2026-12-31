import { homedir } from 'node:os';
import { loopWhile } from '../../runner/interface-processes.mjs';
import { staysSame, turnAfter } from './plan-stations.mjs';
import { listSessions, loadSession, patchSession, PlanError } from './webui-plan.mjs';
import { plannedBy } from './webui-plan-turn.mjs';
import { PARTS, stateOf, viewsOf } from './webui-plan-views.mjs';

const HELD = 'The views of the app are behind the code. Bring them up to date first, then the plan goes on by itself.';
const DUE = {
  impact: { path: '/plan/impact', body: {} },
  draw: { path: '/plan/mockup', body: { undrawn: true } },
};
const FILES = new Set(['uploads', 'pastes', 'mentions']);

const list = (value) => (Array.isArray(value) ? value : []);
const needsOf = (session) => (staysSame(session) ? ['map'] : PARTS);
const ready = (session, now) => Boolean(now) && stateOf(now.parts, needsOf(session)) === 'ok';

const behind = ({ state }) => state !== 'ok' && state !== 'none';

function markOf({ ux, map }) {
  return {
    since: behind(ux) ? (ux.since ?? null) : null,
    commits: behind(ux) ? (ux.commits ?? null) : null,
    files: behind(map) ? (map.missing ?? 0) + (map.gone ?? 0) : 0,
  };
}

export async function freshViews(ctx, session) {
  const { home = homedir(), root, views = viewsOf(root) } = ctx;
  await views.look();
  const now = views.now();
  if (ready(session, now)) {
    if (session.oldViews) {
      patchSession({ home, id: session.id, patch: () => ({ oldViews: undefined }) });
    }
    return null;
  }
  if (session.oldViews) {
    return markOf(now.parts);
  }
  throw Object.assign(new PlanError(409, HELD), { held: true });
}

const byOf = (session) => ({ ...plannedBy(session), provider: session.provider });
const wordsOf = (body) => Object.fromEntries(Object.entries(body ?? {}).filter(([key]) => !FILES.has(key)));

const drawnOld = (mockups) =>
  list(mockups).filter(({ versions, shipping }) =>
    list(versions).some(({ version, oldViews }) => oldViews && list(shipping).includes(version)),
  ).length;

export function viewsFor(session, views) {
  const now = views.peek();
  if (!now) {
    return { state: 'checking', share: 0, parts: null, hold: false, old: false, waits: [], error: null };
  }
  const turns = list(session.heldTurns);
  const state = stateOf(now.parts, needsOf(session));
  const due = turns.length > 0 || Object.hasOwn(DUE, turnAfter(session) ?? '');
  const old = state !== 'ok' && Boolean(session.oldViews);
  return {
    ...now,
    state,
    needs: needsOf(session),
    hold: due && !old && !['ok', 'checking'].includes(state),
    old,
    drawnOld: drawnOld(session.mockups),
    waits: turns.map(({ path, body }) => ({ path, ask: body.ask ?? null, screen: body.screen ?? null })),
    error: session.heldError ?? null,
  };
}

const dueOf = (session) => (list(session.views?.waits).length > 0 ? null : DUE[turnAfter(session)]);

const sameTurn = (one, two) =>
  one.path === two.path && one.body.screen === two.body.screen && one.body.lens === two.body.lens;

export function heldTurns({ home = homedir(), root, views, turns, changed }) {
  let waiting = null;

  const waitingNow = () => {
    waiting ??= new Set(
      listSessions({ home, root })
        .filter((session) => list(session.heldTurns).length > 0)
        .map(({ id }) => id),
    );
    return waiting;
  };

  function keep(id, turn) {
    patchSession({
      home,
      id,
      patch: (session) => ({
        heldTurns: [...list(session.heldTurns).filter((one) => !sameTurn(one, turn)), turn],
        heldError: undefined,
      }),
    });
    waitingNow().add(id);
    changed?.();
  }

  async function run(path, body, given = {}) {
    try {
      return await turns[path](body, given);
    } catch (error) {
      if (!error.held) {
        throw error;
      }
      keep(body.id, { path, body: wordsOf(body), given });
      return { held: true };
    }
  }

  async function goOn(id) {
    const kept = list(loadSession({ home, id })?.heldTurns);
    waitingNow().delete(id);
    if (kept.length === 0) {
      return;
    }
    patchSession({ home, id, patch: () => ({ heldTurns: undefined, heldError: undefined }) });
    changed?.();
    for await (const at of loopWhile((n) => n < kept.length)) {
      const { path, body, given } = kept[at];
      try {
        await run(path, body, given);
      } catch (error) {
        console.error(`A held turn of the plan ${id} failed: ${error.message}`);
        const heldError = error instanceof PlanError ? error.message : 'The turn stopped before it ended.';
        patchSession({ home, id, patch: () => ({ heldError }) });
      }
    }
    changed?.();
  }

  function sweep() {
    const now = views.now();
    const due = [...waitingNow()].filter((id) => {
      const session = loadSession({ home, id });
      return !session || ready(session, now);
    });
    due.forEach((id) => void goOn(id));
  }

  const stop = views.onChange(() => {
    sweep();
    changed?.();
  });

  return {
    run,
    stop,
    act(session, act) {
      const { id } = session;
      const due = dueOf(session);
      if (due) {
        keep(id, { path: due.path, body: { ...due.body, id }, given: {} });
      }
      if (act === 'old') {
        patchSession({ home, id, patch: () => ({ oldViews: { at: new Date().toISOString() } }) });
        void goOn(id);
        return;
      }
      patchSession({ home, id, patch: () => ({ oldViews: undefined, heldError: undefined }) });
      waitingNow().add(id);
      void views.update({ by: byOf(session) }).then(sweep);
    },
    begin: (session) => views.begin(byOf(session)),
  };
}
