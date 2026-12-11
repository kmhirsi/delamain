// What changed between two view models of Web UI v2: the events of SPEC section 6 that concern lanes and nodes. Pure,
// with no DOM, so Node can test it. Also the actions of the orchestrator and the optimizer, and the plan of their
// flights and stamps.
import { answerText } from '../inspector/optimizer-row.mjs';
import { isDone, ticketState } from './lanes.mjs';
import { phaseOf } from '../feature/node.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';

/**
 * @typedef {'created' | 'unblocked' | 'dispatched' | 'phase' | 'fail' | 'soft' | 'pass' | 'needs' | 'died' | 'paused'
 *   | 'gatePass' | 'gateFail' | 'landed'} ChangeType
 */
/**
 * `key` is the run key; with no run it is `p<parent>`, or `loose`. `ticket` is null for a change of a run or a lane.
 * @typedef {{ type: ChangeType, key: string, ticket: number | null }} Change
 */

/** Each ticket of `model`, with its siblings and the key of a ticket with no run. */
function ticketsOf(model) {
  const groups = [
    ...(model.features ?? []).map((f) => ({ own: `p${f.n}`, tickets: f.tickets })),
    { own: 'loose', tickets: model.loose ?? [] },
  ];
  return new Map(groups.flatMap(({ own, tickets }) => tickets.map((t) => [t.n, { t, tickets, own }])));
}

const isBlocked = ({ t, tickets }) =>
  !isDone(t) && (t.openBlockers?.length > 0 || ticketState(t, tickets) === 'blocked');

/** True while an agent or the runner works on the ticket. */
const isActive = ({ t, tickets }) =>
  t.phase !== 'resume' && t.state !== 'resume' && ['progress', 'review'].includes(ticketState(t, tickets));

const hasPassed = ({ t }) => isDone(t) || Boolean(t.history?.some((r) => r.verdict === 'pass'));

const asks = ({ t, tickets }) => ['need', 'stopped'].includes(ticketState(t, tickets));

const segment = ({ t }) => phaseOf(t).segments.indexOf('active');

/** One side of a change, its ticket with the pipeline that `model` has for it. */
const withPipeline = ({ t, ...side }, model) => ({ ...side, t: { ...t, pipeline: pipelineOf(t, model) } });

/** True when a round of `next` has the verdict `verdict` and the same round of `old` did not. */
function newRound(old, next, verdict) {
  const had = new Set((old.t.history ?? []).filter((r) => r.verdict === verdict).map((r) => r.round));
  return Boolean(next.t.history?.some((r) => r.verdict === verdict && !had.has(r.round)));
}

/** The test of each change of a ticket, in the order the changes happen. */
const TICKET_CHANGES = {
  unblocked: (old, next) => isBlocked(old) && !isBlocked(next) && !isDone(next.t),
  fail: (old, next) => newRound(old, next, 'fail'),
  soft: (old, next) => newRound(old, next, 'soft'),
  dispatched: (old, next) => !isActive(old) && isActive(next),
  phase: (old, next) => isActive(old) && isActive(next) && segment(old) !== segment(next),
  pass: (old, next) => !hasPassed(old) && hasPassed(next),
  needs: (old, next) => !asks(old) && asks(next),
  gatePass: (old, next) => !old.t.gate?.end && next.t.gate?.end?.ok === true,
  gateFail: (old, next) => !old.t.gate?.end && next.t.gate?.end?.ok === false,
};

function ticketChanges(prev, next) {
  const before = ticketsOf(prev);
  return Array.from(ticketsOf(next), ([n, now]) => {
    const old = before.get(n);
    const types = old
      ? Object.keys(TICKET_CHANGES).filter((type) =>
          TICKET_CHANGES[type](withPipeline(old, prev), withPipeline(now, next)),
        )
      : ['created'];
    return types.map((type) => ({ type, key: now.t.run ?? now.own, ticket: n }));
  }).flat();
}

function runChanges(prev, next) {
  return (next.runs ?? []).flatMap((run) => {
    const old = prev.runs?.find((r) => r.key === run.key);
    if (!old) {
      return [];
    }
    return [
      ['died', !old.died && run.died],
      ['paused', !old.pause && run.pause],
    ]
      .filter(([, happened]) => happened)
      .map(([type]) => ({ type, key: run.key, ticket: null }));
  });
}

function landings(prev, next) {
  const open = new Set((prev.features ?? []).map((f) => f.n));
  const shipped = new Set((prev.shipped ?? []).map((f) => f.n));
  return (next.shipped ?? [])
    .filter((f) => open.has(f.n) && !shipped.has(f.n))
    .map((f) => ({ type: 'landed', key: `p${f.n}`, ticket: null }));
}

/**
 * The changes from the view model `prev` to `next`. The first read of the server is no change.
 * @returns {Change[]}
 */
export function diffModel(prev, next) {
  if (!prev || !next || prev.webui?.ready === false) {
    return [];
  }
  return [...ticketChanges(prev, next), ...runChanges(prev, next), ...landings(prev, next)];
}

/** One flight lasts at most this long. */
const FLIGHT = 600;
const STAMP = 4000;
const HIGHLIGHT = 1000;
/** More than `BATCH` actions within `WINDOW` share one flight. */
const BATCH = 3;
const WINDOW = 5000;
/** Below this width a stamp goes on the row, with no flight. */
const NARROW = 900;

/**
 * An action on a ticket by the orchestrator of `parent` or by the optimizer, at the time `t` (milliseconds or an ISO
 * date). A `read` changed nothing.
 * @typedef {{ id?: string, t?: number | string, ticket: number, from?: 'orchestrator' | 'optimizer', parent?: number,
 *   text?: string, read?: boolean }} Action
 */

function orchestratorActions(model) {
  return (model.hive?.orchestrators ?? []).flatMap(({ parent, actions = [] }) =>
    actions.map((a) => ({ ...a, id: `o${parent}:${a.id}`, from: 'orchestrator', parent })),
  );
}

function optimizerActions(model) {
  return (model.features ?? []).flatMap((f) =>
    f.tickets.flatMap((ticket) =>
      (ticket.optimizer ?? []).map((row) => ({
        id: `opt:${row.id}`,
        from: 'optimizer',
        parent: f.n,
        ticket: ticket.n,
        text: answerText(row),
        read: row.answer === 'keep' || !row.applied,
      })),
    ),
  );
}

/**
 * The actions that `next` has and `prev` did not. An orchestrator or a ticket that `prev` did not know brings none:
 * its actions can be old.
 * @returns {Action[]}
 */
export function newActions(prev, next) {
  if (!prev || !next || prev.webui?.ready === false) {
    return [];
  }
  const seen = new Set([...orchestratorActions(prev), ...optimizerActions(prev)].map((a) => a.id));
  const parents = new Set((prev.hive?.orchestrators ?? []).map((o) => o.parent));
  const tickets = ticketsOf(prev);
  return [
    ...orchestratorActions(next).filter((a) => parents.has(a.parent)),
    ...optimizerActions(next).filter((a) => tickets.has(a.ticket)),
  ].filter((a) => !seen.has(a.id));
}

const timeOf = (t, now) => {
  const ms = typeof t === 'number' ? t : Date.parse(t);
  return Number.isFinite(ms) ? ms : now;
};

/** The changes that share a flight: each alone, or all of a window that holds more than `BATCH`. */
function batches(changes) {
  const found = [];
  let i = 0;
  while (i < changes.length) {
    const end = changes[i].t + WINDOW;
    const within = changes.slice(i).filter((a) => a.t <= end);
    const group = within.length > BATCH ? within : [changes[i]];
    found.push(group);
    i += group.length;
  }
  return found;
}

const stampOf = ({ ticket, from, text = '' }, start, row) => ({ ticket, from, text, start, duration: STAMP, row });

/** One stamp per ticket of `group`, with its latest action, not before `landing`. */
function stampsOf(group, landing, row) {
  const latest = new Map(group.map((a) => [a.ticket, a]));
  return Array.from(latest.values(), (a) => stampOf(a, Math.max(a.t, landing), row));
}

/**
 * The flights, stamps, highlights and eye tags of `actions`; those that are over at `now` are left out. One flight
 * is in the air at a time. A read gets a tag alone. With reduced motion a highlight takes the place of a flight;
 * below 900 px the stamp is on the row, with no flight.
 * @param {Action[]} actions
 * @param {{ now?: number, reducedMotion?: boolean, width?: number }} [options]
 */
export function flightPlan(actions, { now = Date.now(), reducedMotion = false, width = Infinity } = {}) {
  const row = width < NARROW;
  const timed = (actions ?? []).map((a) => Object.assign({}, a, { t: timeOf(a.t, now) })).toSorted((a, b) => a.t - b.t);
  const plan = { flights: [], stamps: [], highlights: [], tags: [] };
  plan.tags = timed.filter((a) => a.read).map((a) => stampOf(a, a.t, row));
  let free = -Infinity;
  for (const group of batches(timed.filter((a) => !a.read))) {
    let landing = -Infinity;
    if (!reducedMotion && !row) {
      const [{ ticket, from, parent, t }] = group;
      const start = Math.max(t, free);
      landing = start + FLIGHT;
      free = landing;
      const tickets = [...new Set(group.map((a) => a.ticket))];
      plan.flights.push({ ticket, tickets, from, parent, start, duration: FLIGHT });
    }
    const stamps = stampsOf(group, landing, row);
    plan.stamps.push(...stamps);
    if (reducedMotion) {
      plan.highlights.push(...stamps.map(({ ticket, start }) => ({ ticket, start, duration: HIGHLIGHT })));
    }
  }
  const running = ({ start, duration }) => start + duration > now;
  return Object.fromEntries(Object.entries(plan).map(([name, list]) => [name, list.filter(running)]));
}
