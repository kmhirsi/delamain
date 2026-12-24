import { EFFORTS, TIERS, tierKey } from '../../../../runner/interface-ladder.mjs';
import { h, icon, rowOf } from '../../shell/dom.mjs';
import { orb, stateMark, tierColour, tierName } from '../../shell/marks.mjs';
import { roleName } from '../feature/ticket-team.mjs';
import { plogo } from './agents-marks.mjs';

const LEAST = 2;

const button = (props, click, ...kids) => {
  const el = h('button', { type: 'button', ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
};

export function onCall(roles, { live, selected, open, all }) {
  const faces = roles.map(({ role }) => {
    const at = live[role];
    return button(
      { class: 'ag-face', 'aria-pressed': String(role === selected), 'data-item': `call-${role}` },
      () => open(role),
      orb({ role, size: 26, model: at?.model, still: !at, plain: !at }),
      roleName(role),
    );
  });
  return h(
    'section',
    { class: 'ag-card ag-call kit-float' },
    h('h2', {}, 'On call'),
    h('div', {}, ...faces),
    button(
      { class: 'kit-bare', title: 'All agents, with their numbers', 'aria-label': 'All agents' },
      all,
      icon('next'),
    ),
  );
}

function stepsOf(tier, k, used) {
  const bars = EFFORTS.map((_, j) =>
    h('i', {}, ...Array.from({ length: LEAST + k * EFFORTS.length + j }, () => h('b', {}))),
  );
  return h(
    'span',
    { class: 'ag-tier', style: `--m:${tierColour(tier)}`, 'data-off': !used.includes(tier) },
    h('span', {}, ...bars),
    h('small', {}, tierName(tier)),
  );
}

export function ladderMini({ used, provider, backup, open }) {
  const own = used?.map(tierKey) ?? TIERS;
  const after = backup ? `, and on ${backup.displayName} after a usage limit` : '';
  const title = `Runs on ${provider.displayName}${after}. A failed ticket climbs one step.`;
  return button(
    { class: 'ag-card ag-mini kit-float', title, 'aria-label': `Ladder. ${title}` },
    open,
    h('h2', {}, 'Ladder'),
    h('span', { class: 'ag-steps' }, ...TIERS.map((tier, k) => stepsOf(tier, k, own))),
    h('span', { class: 'ag-on' }, plogo(provider), ...(backup ? [icon('next'), plogo(backup)] : [])),
  );
}

export function workOn(role, model) {
  const titles = new Map((model.features ?? []).flatMap((f) => f.tickets ?? []).map((t) => [t.n, t.title]));
  const live = (model.hive?.agents ?? []).filter((a) => a.role === role);
  return live.map(({ key, ticket, model: tier }) => {
    const href = `#feature/${String(key).slice(1)}?sel=${ticket}`;
    const link = h('a', { href }, titles.get(ticket) ?? `#${ticket}`);
    return rowOf({}, stateMark('progress', 'At work'), link, tierName(tier));
  });
}
