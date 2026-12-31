import { h } from '../../shell/dom.mjs';
import { CONTRACT, STATIONS, stationsOf, staysSame } from '../../../plan/plan-stations.mjs';
import { agentWord } from './plan-agents.mjs';
import { glyph, ticketsState } from './plan-rail.mjs';
import { keepOpen, viewsMenu, viewWord } from './plan-fresh.mjs';
import { lensEmpty } from './plan-seat.mjs';
import { rippleOf } from './plan-ripple.mjs';
import { asking } from './plan-session.mjs';

const TIP_MS = 2600;
const last = STATIONS.length - 1;
const boxes = new WeakMap();

const nowIn = (stations) => stations.findIndex((one) => one.state === 'now');

const toWork = ({ id, state }) => state === 'open' || (state === 'now' && CONTRACT.includes(id));

function wordOf(session, station) {
  if (station.changed) {
    return ['changed', true];
  }
  if (['spec', 'tickets'].includes(station.id) && session.stale && !session.published && station.open) {
    return ['out of date', true];
  }
  if (station.id === 'interview' && asking(session).length > 0) {
    return [`${asking(session).length} open`, true];
  }
  const { warnings } = ticketsState(session);
  if (station.id === 'tickets' && station.state !== 'done' && warnings > 0) {
    return [`${warnings} to check`, true];
  }
  if (station.id === 'tickets' && !station.open && session.scopeState === 'approved') {
    return ['after the contract', false];
  }
  if (station.state === 'skipped') {
    return [staysSame(session) ? 'no change' : 'no screen', false];
  }
  if (toWork(station) && !viewWord(session, station.id)) {
    return [lensEmpty(session, station.id) ? 'not started' : 'to approve', false];
  }
  const view = station.state === 'done' ? null : viewWord(session, station.id);
  return view ?? [station.result, false];
}

function refuse(box, el, tip, why) {
  el.animate?.([{ translate: '0' }, { translate: '-4px' }, { translate: '4px' }, { translate: '0' }], {
    duration: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 320,
  });
  tip.textContent = why;
  tip.dataset.on = 'true';
  tip.style.setProperty('--tip-at', el.style.getPropertyValue('--at'));
  clearTimeout(box.timer);
  box.timer = setTimeout(() => {
    tip.dataset.on = 'false';
  }, TIP_MS);
}

function stationButton(session, station, { box, at, shown, tip }) {
  const own = wordOf(session, station);
  const said = agentWord(session.id, station.id);
  const [word, tone, lead] = said ?? own;
  const warn = tone === true || tone === 'amber' || tone === 'red';
  const el = h(
    'button',
    {
      type: 'button',
      'data-item': `tile:${station.id}`,
      'data-state': station.state,
      'data-changed': station.changed ? 'true' : null,
      'data-ripple': rippleOf(session, station.id),
      'aria-current': station.id === shown ? 'step' : null,
      'aria-disabled': station.open ? null : 'true',
      style: `--at:${at / last}`,
      title: station.open ? `Open ${station.name}` : station.why,
    },
    h('span', { class: 'pf-dot', 'aria-hidden': 'true' }, glyph('check')),
    h('b', {}, station.name),
    h(
      'small',
      {
        'data-warn': warn ? 'true' : null,
        'data-word': own[0],
        'data-agent': said ? 'true' : null,
        'data-tone': typeof tone === 'string' ? tone : null,
      },
      lead ? h('span', { class: 'vf-lead' }, `${lead} `) : null,
      word,
    ),
  );
  el.addEventListener('click', () => {
    const now = box.stations[at];
    if (now.open) {
      box.pick(now);
    } else {
      refuse(box, el, tip, now.why);
    }
  });
  return el;
}

export function stationWords(track, plan) {
  for (const lens of track ? CONTRACT : []) {
    const small = track.querySelector(`[data-item="tile:${lens}"] > small`);
    const [word, tone] = agentWord(plan, lens) ?? [];
    if (small && word) {
      small.dataset.agent = 'true';
      small.dataset.tone = tone;
      small.textContent = word;
    } else if (small?.dataset.agent) {
      delete small.dataset.agent;
      delete small.dataset.tone;
      small.textContent = small.dataset.word;
    }
  }
}

export function trackOf(session, fx = {}, { shown = null, works = false, share = 0 } = {}) {
  const stations = stationsOf(session);
  const now = nowIn(stations);
  const box = {
    stations,
    timer: 0,
    pick: (one) => fx.pick?.(one.state === 'now' ? null : one.id, null),
  };
  const tip = h('p', { class: 'pf-tip', role: 'status', 'data-on': 'false' });
  const el = h(
    'nav',
    {
      class: 'pf-track',
      'aria-label': 'Steps of the plan',
      'data-works': works ? 'true' : null,
      style: `--now:${now / last};--next:${Math.min(1, (now + 1) / last)};--fill:${(now + share) / last}`,
    },
    h('span', { class: 'pf-contract', 'aria-hidden': 'true' }),
    viewsMenu(session),
    h('span', { class: 'pf-wire', 'aria-hidden': 'true' }, h('i'), h('i')),
    h('ol', {}, ...stations.map((one, at) => h('li', {}, stationButton(session, one, { box, at, shown, tip })))),
    tip,
  );
  boxes.set(el, box);
  return el;
}

export function renewTrack(old, next) {
  const { stations, pick } = boxes.get(next);
  const box = boxes.get(old);
  if (nowIn(box.stations) !== nowIn(stations)) {
    old.querySelector('.pf-tip').dataset.on = 'false';
  }
  Object.assign(box, { stations, pick });
  keepOpen(old, next);
}
