// What changed between two view models of Web UI v2: the events of SPEC section 6 that concern lanes and nodes. Pure,
// with no DOM, so Node can test it.
import { isDone, ticketState } from './lanes.mjs';
import { phaseOf } from './node.mjs';
import { pipelineOf } from './stages.mjs';

/**
 * @typedef {'created' | 'unblocked' | 'dispatched' | 'phase' | 'fail' | 'soft' | 'pass' | 'needs' | 'died' | 'paused'
 *   | 'landed'} ChangeType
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
