// The ladder rail of the inspector: the 9 rungs of the model and effort ladder, and where a ticket stands on
// them. SPEC section 4.2. The import has no DOM access, so Node can test it.
import { EFFORTS, MODELS, tierAt } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { modelName, tierClass } from '../../shell/marks.mjs';

const LADDER = Array.from({ length: MODELS.length * EFFORTS.length }, (_, i) => tierAt(MODELS[0], i));

/** The place of a tier on the ladder: haiku medium is 0. -1 for no known tier. */
function indexOf(tier) {
  const model = tier?.model?.toLowerCase();
  return LADDER.findIndex((t) => t.model === model && t.effort === tier.effort);
}

/** The first rung of the planned model; -1 for a person or no plan. */
function plannedIndex(planned) {
  const m = MODELS.indexOf(String(planned ?? '').toLowerCase());
  return m === -1 ? -1 : m * EFFORTS.length;
}

/**
 * The rungs that a FAIL left: those of a hard FAIL, and those of a soft FAIL below the current one. With no
 * history, each rung from the planned one up to the current one.
 */
function failedRungs(history, { plan, now }) {
  if (history.length === 0) {
    return new Set(LADDER.map((_, i) => i).filter((i) => plan !== -1 && i >= plan && i < now));
  }
  const left = history.filter((r) => r.verdict === 'fail' || (r.verdict === 'soft' && indexOf(r.tier) < now));
  return new Set(left.map((r) => indexOf(r.tier)));
}

/**
 * The state of each rung, haiku medium first, and the rungs left before a stop.
 * @param {{ planned?: string | null, tier?: { model: string, effort: string } | null, phase?: string | null,
 *   history?: { tier: { model: string, effort: string }, verdict: string }[] }} ticket
 * @returns {{ rungs: { model: string, effort: string,
 *   state: 'below' | 'failed' | 'current' | 'todo' }[], left: number }}
 */
export function rungs(ticket) {
  const history = ticket.history ?? [];
  const plan = plannedIndex(ticket.planned);
  const known = indexOf(ticket.tier ?? history.at(-1)?.tier);
  // Before the first round the ticket stands on the first rung of its plan.
  const now = known === -1 ? plan : known;
  const stopped = ticket.phase === 'exhausted';
  const failed = failedRungs(history, { plan, now });
  if (stopped && now !== -1) {
    failed.add(now);
  }
  const stateOf = (i) => {
    if (i === now && !stopped) {
      return 'current';
    }
    if (failed.has(i)) {
      return 'failed';
    }
    return i < plan ? 'below' : 'todo';
  };
  const left = stopped || now === -1 ? 0 : LADDER.length - 1 - now;
  return { rungs: LADDER.map(({ model, effort }, i) => ({ model, effort, state: stateOf(i) })), left };
}

const MARKS = { failed: '✕', current: '●' };

function bar({ model, effort, state }, i, models) {
  const title = `${modelName(model, models)} ${effort}: ${state}`;
  return h('i', { class: state, 'data-m': MARKS[state] ?? '', 'data-i': i, title });
}

/** What the rail says beside its bars: the tier, the rung and the rungs left. */
function words(list, left, models) {
  const current = list.findIndex((r) => r.state === 'current');
  const at = current === -1 ? list.findLastIndex((r) => r.state === 'failed') : current;
  if (at === -1) {
    return [h('b', {}, 'No tier')];
  }
  const { model, effort } = list[at];
  return [
    h('b', {}, `${modelName(model, models)} · ${effort}`),
    h('span', {}, `rung ${at + 1} of ${list.length}`),
    h('span', {}, `${left} left before a stop`),
  ];
}

/** The ladder rail of `ticket`. */
export function ladderRail(ticket, models) {
  const { rungs: list, left } = rungs(ticket);
  const groups = MODELS.map((model, m) => {
    const own = list.slice(m * EFFORTS.length, (m + 1) * EFFORTS.length);
    const bars = own.map((r, i) => bar(r, m * EFFORTS.length + i, models));
    return h(
      'div',
      { class: `grp c-${tierClass(model)}` },
      h('div', { class: 'rungs' }, ...bars),
      h('span', { class: `mp ${tierClass(model) ?? ''}` }, modelName(model, models)),
    );
  });
  return h('div', { class: 'ladder' }, ...groups, h('div', { class: 'say' }, ...words(list, left, models)));
}
