import { impactTurn } from './webui-impact.mjs';
import { change, loadSession, patchSession } from './webui-plan.mjs';
import { staleOf } from './webui-revisions.mjs';

const LENSES = ['code', 'story', 'ui'];
const DOWN = ['spec', 'tickets'];
const ASK_MAX = 7000;
const NAME = { story: 'Journeys', code: 'Architecture', ui: 'UI' };

const active = new Set();

export const cascading = (id) => active.has(id);

const names = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);

export function updateAsk(stale) {
  const head = [
    `${names(stale.parts.map((p) => NAME[p]))} changed after you wrote the spec and the tickets.`,
    'Update the spec outline and the tickets so they match what the plan now says, and keep what still holds.',
    'What changed:',
  ].join(' ');
  const more = stale.count > stale.lines.length ? [`and ${stale.count - stale.lines.length} more changes`] : [];
  return [head, ...[...stale.lines, ...more].map((line) => `- ${line}`)].join('\n').slice(0, ASK_MAX);
}

const stepsOf = (ids, status) => Object.fromEntries(ids.map((one) => [one, status]));

function plan(session, from) {
  const live = Boolean(session.draft) && !session.published;
  const lenses = from === 'interview' && Boolean(session.impact) && !session.published;
  return { lenses, down: live };
}

function record(home, id, patch) {
  return patchSession({
    home,
    id,
    patch: (s) => ({ cascade: { ...s.cascade, ...(typeof patch === 'function' ? patch(s.cascade) : patch) } }),
  });
}

const mark = (ids, status) => (c) => ({ steps: { ...c.steps, ...stepsOf(ids, status) } });

async function walk(ctx, { id, what, todo }) {
  if (todo.lenses) {
    record(ctx.home, id, mark(LENSES, 'running'));
    ctx.changed?.();
    await impactTurn(ctx, {
      id,
      ask: `The owner changed the plan: ${what}. Update the impact to match the settled decisions.`,
    });
    record(ctx.home, id, mark(LENSES, 'done'));
    ctx.changed?.();
  }
  const stale = todo.down ? staleOf(loadSession({ home: ctx.home, id })) : null;
  if (!stale) {
    record(ctx.home, id, mark(DOWN, 'skipped'));
    return;
  }
  record(ctx.home, id, mark(DOWN, 'running'));
  ctx.changed?.();
  await change({ home: ctx.home, id, comment: updateAsk(stale), ticket: null, spawn: ctx.spawn });
  record(ctx.home, id, mark(DOWN, 'done'));
}

export function offerCascade(ctx, { id, from, what }) {
  const session = loadSession({ home: ctx.home, id });
  if (!session || active.has(id)) {
    return null;
  }
  const todo = plan(session, from);
  if (!todo.lenses && !todo.down) {
    return null;
  }
  const queued = [...(todo.lenses ? LENSES : []), ...(todo.down ? DOWN : [])];
  patchSession({
    home: ctx.home,
    id,
    patch: () => ({
      cascade: {
        id: Date.now().toString(36),
        from: session.revisions?.at(-1)?.n ?? 0,
        what: String(what || session.revisions?.at(-1)?.what || 'the plan').slice(0, 200),
        at: new Date().toISOString(),
        steps: stepsOf(queued, 'queued'),
        state: 'offered',
        lenses: todo.lenses,
        down: todo.down,
        error: null,
      },
    }),
  });
  ctx.changed?.();
  return true;
}

export function declineCascade({ home, id }) {
  return patchSession({ home, id, patch: () => ({ cascade: null }) });
}

export function runCascade(ctx, { id }) {
  const session = loadSession({ home: ctx.home, id });
  const offer = session?.cascade;
  if (!offer || offer.state !== 'offered' || active.has(id)) {
    return null;
  }
  active.add(id);
  record(ctx.home, id, { state: 'running' });
  ctx.changed?.();
  const todo = { lenses: Boolean(offer.lenses), down: Boolean(offer.down) };
  return walk(ctx, { id, what: offer.what, todo })
    .catch((error) => record(ctx.home, id, { error: String(error?.message ?? error).slice(0, 300) }))
    .finally(() => {
      active.delete(id);
      try {
        record(ctx.home, id, (c) => ({
          state: 'done',
          steps: Object.fromEntries(
            Object.entries(c?.steps ?? {}).map(([k, v]) => [k, v === 'done' || v === 'skipped' ? v : 'stopped']),
          ),
        }));
      } catch {}
      ctx.changed?.();
    });
}
