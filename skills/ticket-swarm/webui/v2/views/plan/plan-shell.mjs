import { h } from '../../shell/dom.mjs';
import { TILES } from '../../../plan/plan-tiles.mjs';
import { asking, firstRound, stepBar, thinking, titleOf } from './plan-session.mjs';
import { blockers, lensesIn, openDecisions } from './plan-lenses.mjs';
import { costOf, gateOf, glyph, mark, nextThings, partName, partState, ticketsState } from './plan-rail.mjs';
import { tierName } from '../../shell/marks.mjs';
import { rippleOf } from './plan-ripple.mjs';

export const TAB_NAME = Object.fromEntries(TILES.map(([id, name]) => [id, name]));

const SHORT = { interview: 'Questions', code: 'Architecture', story: 'UX', ui: 'UI' };

export const shortName = (part) => SHORT[part] ?? TAB_NAME[part] ?? partName(part);

export function planHead(ui, session) {
  return h(
    'header',
    { class: 'focus-head' },
    h('a', { class: 'back', href: '#plan' }, 'All sessions'),
    h('h1', { title: titleOf(session) }, titleOf(session)),
    stepBar(ui, session),
  );
}

export function tabButton(
  id,
  { on, click, title, name = TAB_NAME[id], badge = null, count = null, hint = null, ripple = null },
) {
  const el = h(
    'button',
    {
      type: 'button',
      class: 'focus-tab',
      role: 'tab',
      'data-item': `tile:${id}`,
      'aria-selected': String(on),
      'data-hint': hint,
      'data-ripple': ripple,
      title,
    },
    ...[badge, name, count].filter(Boolean),
  );
  el.addEventListener('click', click);
  return el;
}

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

export function mainAction(session, fx, lens) {
  if (session.published) {
    return null;
  }
  const state = partState(session, lens, fx.impacting);
  const signed = state.kind === 'signed';
  const left = session.impact ? blockers(session, lens) : ['No impact yet.'];
  const name = shortName(lens);
  return button(
    `signoff:${lens}`,
    () => fx.signoff?.(lens, !signed),
    {
      class: signed ? 'ghost' : 'primary',
      disabled: fx.saving || state.kind === 'waiting' || (!signed && left.length > 0) ? true : null,
      title: !signed && left.length > 0 ? left.join('\n') : null,
      'aria-pressed': String(signed),
    },
    signed ? null : glyph('check'),
    signed ? 'Take back' : state.kind === 'changed' ? `Approve ${name} again` : `Approve ${name}`,
  );
}

const canSign = (session, fx, part) =>
  lensesIn(session).includes(part) &&
  Boolean(session.impact) &&
  !session.published &&
  session.signoff?.[part] !== true &&
  partState(session, part, fx.impacting).kind !== 'waiting' &&
  blockers(session, part).length === 0;

function createButton(fx, text) {
  return button(
    'gate-create',
    () => fx.create?.(),
    { class: 'primary', disabled: fx.publishing ? true : null },
    fx.publishing ? 'Creating…' : text,
  );
}

function frameMain(session, fx, part) {
  if (session.draft && !session.published && (session.impactRunning || fx.impacting || thinking(session))) {
    return h(
      'span',
      { class: 'pf-working', role: 'status', 'data-item': 'planner-busy' },
      session.impact ? 'The planner is changing the plan…' : 'The planner is working…',
    );
  }
  if (session.published) {
    return session.published.complete
      ? h(
          'p',
          { class: 'chip', 'data-tone': 'green', 'data-item': 'gate-done' },
          `On the board under #${session.published.parent}`,
        )
      : createButton(fx, 'Create the missing tickets');
  }
  if (!fx.history && canSign(session, fx, part)) {
    return mainAction(session, fx, part);
  }
  const next = nextThings(session, fx.impacting)[0];
  if (part === 'ui' && (session.mockups ?? []).some((m) => m.running)) {
    return h('span', { class: 'pf-working', role: 'status', 'data-item': 'designer-busy' }, 'The designer is drawing…');
  }
  if (next?.draw && next.part === part && !fx.history) {
    return button(
      'draw-undrawn',
      () => fx.drawUndrawn?.(),
      { class: 'primary', disabled: fx.sending ? true : null },
      next.text.replace('draw', 'Draw'),
    );
  }
  if (next) {
    const sign = next.text.startsWith('sign ');
    const choices = next.sub === 'decisions' ? openDecisions(session).length : 0;
    const text = sign
      ? `approve ${shortName(next.part)}`
      : choices > 0
        ? `make ${choices} look choice${choices === 1 ? '' : 's'}`
        : next.text;
    const open = next.screen ? next.screen === fx.selected && !fx.aims?.ui : !next.sub || next.sub === fx.sub;
    const here = !fx.history && next.part === part && open;
    return here
      ? null
      : button('next', () => fx.pick?.(next.part, next.sub, next.screen), { class: 'primary' }, `Next: ${text}`);
  }
  const gate = gateOf(session);
  return gate.ready ? createButton(fx, `Next: create ${gate.tickets} ticket${gate.tickets === 1 ? '' : 's'}`) : null;
}

export function frameHead(session, fx, part) {
  const signed = !fx.history && session.signoff?.[part] === true && !session.published;
  const designer = part === 'ui' && fx.selected && !fx.aims?.ui;
  return h(
    'header',
    { class: 'pf-headbar' },
    h('a', { class: 'back', href: '#plan', title: 'All sessions', 'aria-label': 'All sessions' }, '←'),
    h('h1', { title: titleOf(session) }, titleOf(session).split('. ')[0]),
    h('span', { class: 'pf-cost', title: 'What planning it cost so far' }, `${tierName('tier3')} · ${costOf(session)}`),
    h(
      'div',
      { class: 'pf-headbar-acts' },
      button(
        'history',
        () => (fx.history ? fx.historyClose?.() : fx.historyOpen?.()),
        { class: 'ghost', 'aria-pressed': String(Boolean(fx.history)) },
        'History',
      ),
      button('ask-open', () => fx.ui?.other?.(), { class: 'ghost' }, `Ask the ${designer ? 'designer' : 'planner'}`),
      signed ? mainAction(session, fx, part) : null,
      frameMain(session, fx, part),
    ),
  );
}

function tabCount(session, id, state, tickets) {
  if ((id === 'spec' || id === 'tickets') && session.stale && session.draft && !session.published) {
    return h('small', { 'data-warn': 'true' }, 'out of date');
  }
  if (id === 'tickets') {
    return tickets.total > 0
      ? h(
          'small',
          { 'data-warn': tickets.warnings > 0 ? 'true' : null },
          tickets.warnings > 0 ? `▲ ${tickets.warnings}` : String(tickets.total),
        )
      : null;
  }
  if (id === 'interview') {
    const left = asking(session).length;
    return left > 0 ? h('small', { 'data-warn': 'true' }, `${left} open`) : null;
  }
  return ['fail', 'need', 'changed'].includes(state?.kind) ? h('small', { 'data-warn': 'true' }, state.word) : null;
}

export function frameTabs(session, fx, part) {
  const tickets = ticketsState(session);
  const asked = (session.decisions ?? []).length > 0;
  const lenses = ['code', 'story', 'ui'].filter((id) => lensesIn(session).includes(id));
  const ids = [...(asked || firstRound(session) ? ['interview'] : []), ...lenses, 'spec', 'tickets'];
  return h(
    'div',
    { class: 'focus-tabs' },
    h(
      'div',
      { role: 'tablist', 'aria-label': 'Parts of the plan' },
      ...ids.map((id) => {
        const state = lenses.includes(id) ? partState(session, id, fx.impacting) : null;
        const done = state?.kind === 'signed' || (id === 'interview' && asked && asking(session).length === 0);
        return tabButton(id, {
          on: !fx.history && id === part,
          click: () => fx.pick?.(id, null),
          name: shortName(id),
          title: `Open ${shortName(id)}`,
          badge: done ? mark('signed') : null,
          count: tabCount(session, id, state, tickets),
          ripple: rippleOf(session, id),
        });
      }),
    ),
  );
}
