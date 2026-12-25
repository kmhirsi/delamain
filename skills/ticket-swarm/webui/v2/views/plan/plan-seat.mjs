import { h } from '../../shell/dom.mjs';
import { VIEW_NAMES } from '../../shell/seat.mjs';
import { heldFor, hostView } from '../contract/contract-host.mjs';
import { contractItems } from '../contract/contract-items.mjs';
import { impactPrice, unread } from './plan-lenses.mjs';
import { asks, button } from './plan-pane.mjs';

const hosts = new Map();
const NOT_READ = 'The planner did not read this file';
let last = null;
let drawn = 0;

const list = (value) => (Array.isArray(value) ? value : []);

function sinceOf(session, part, { kind, at }) {
  const found = list(session.signatures?.[part]?.changes).find((one) => one.kind === kind && one.key === at[0]);
  return found ? 'Changed since you approved it' : null;
}

export function planItems(session, part) {
  const items = contractItems(session.impact, { screens: session.screens })[part];
  const skipped = new Set(
    list(session.impact?.files)
      .filter(unread)
      .map(({ path }) => path),
  );
  return items.map((one) => {
    const why = sinceOf(session, part, one) ?? (one.kind === 'file' && skipped.has(one.at[0]) ? NOT_READ : null);
    return Object.assign(one, { why });
  });
}

function hostOf(session, part) {
  const key = `${session.id}:${part}`;
  if (!hosts.has(key)) {
    hosts.set(key, h('div', { class: 'pf-seat', 'data-seat': part }));
  }
  return hosts.get(key);
}

function extrasOf(session, fx, part, sections) {
  const aim = asks(fx, part);
  const items = planItems(session, part);
  const held = heldFor(session.id, part);
  const { impact } = session;
  if (sections) {
    drawn += 1;
  }
  return {
    key: JSON.stringify([session.id, part, impact, items.map(({ why, bad }) => [why, bad]), sections ? drawn : null]),
    impact: impact ?? null,
    branch: null,
    items,
    held,
    title: VIEW_NAMES[part],
    lead: part === 'story' ? (impact?.story?.text ?? null) : null,
    top: () => [],
    foot: () => [],
    onPick: (one) => aim(one ? { name: one.name, title: one.title ?? one.name } : null),
    sections: sections ?? [],
  };
}

const SEEN = {
  code: 'the code as it is',
  story: 'the app as it is',
};

function estimate(session, fx, part) {
  return h(
    'p',
    { class: 'pf-strip' },
    h('span', {}, `No impact yet: this is ${SEEN[part]}. One planner turn marks the changes, ${impactPrice(session)}.`),
    button('estimate-impact', () => fx.impact?.(''), { disabled: fx.sending ? true : null }, 'Estimate the impact'),
  );
}

export function syncSeat() {
  if (last?.host.isConnected) {
    void hostView(last.host, last.part, last.extras, { model: last.model(), redraw: syncSeat });
  }
}

export function seatStage(session, fx, part, sections = null) {
  const host = hostOf(session, part);
  last = { host, part, extras: extrasOf(session, fx, part, sections), model: () => fx.model?.() ?? null };
  queueMicrotask(syncSeat);
  return h(
    'div',
    { class: 'pf-seated' },
    !session.impact && Object.hasOwn(SEEN, part) ? estimate(session, fx, part) : null,
    host,
  );
}
