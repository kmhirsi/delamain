import { isDone, ticketState } from './lanes.mjs';
import { phaseOf } from '../feature/node.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';

function ticketsOf(model) {
  const groups = [
    ...(model.features ?? []).map((f) => ({ own: `p${f.n}`, tickets: f.tickets })),
    { own: 'loose', tickets: model.loose ?? [] },
  ];
  return new Map(groups.flatMap(({ own, tickets }) => tickets.map((t) => [t.n, { t, tickets, own }])));
}

const isBlocked = ({ t, tickets }) =>
  !isDone(t) && (t.openBlockers?.length > 0 || ticketState(t, tickets) === 'blocked');

const isActive = ({ t, tickets }) =>
  t.phase !== 'resume' && t.state !== 'resume' && ['progress', 'review'].includes(ticketState(t, tickets));

const hasPassed = ({ t }) => isDone(t) || Boolean(t.history?.some((r) => r.verdict === 'pass'));

const asks = ({ t, tickets }) => ['need', 'stopped'].includes(ticketState(t, tickets));

const segment = ({ t }) => phaseOf(t).segments.indexOf('active');

const withPipeline = ({ t, ...side }, model) => ({ ...side, t: { ...t, pipeline: pipelineOf(t, model) } });

function newRound(old, next, verdict) {
  const had = new Set((old.t.history ?? []).filter((r) => r.verdict === verdict).map((r) => r.round));
  return Boolean(next.t.history?.some((r) => r.verdict === verdict && !had.has(r.round)));
}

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

export function diffModel(prev, next) {
  if (!prev || !next || prev.webui?.ready === false) {
    return [];
  }
  return [...ticketChanges(prev, next), ...runChanges(prev, next), ...landings(prev, next)];
}

export function passedWords(changes, model) {
  const tickets = [...(model.features ?? []).flatMap((f) => f.tickets), ...(model.loose ?? [])];
  return changes
    .filter(({ type }) => type === 'pass')
    .map(({ ticket }) => {
      const { title, costUsd = 0 } = tickets.find((t) => t.n === ticket) ?? {};
      return `#${ticket} ${title ?? ''} passed for $${costUsd.toFixed(2)}`;
    });
}
