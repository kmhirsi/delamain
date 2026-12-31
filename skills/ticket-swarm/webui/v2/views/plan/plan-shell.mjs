import { h } from '../../shell/dom.mjs';
import { AGENTS } from './plan-agents.mjs';
import { stationsOf } from '../../../plan/plan-stations.mjs';
import { costOf, partName } from './plan-rail.mjs';
import { planHead } from '../../shell/plan-orbs.mjs';
import { plannerName } from './plan-box.mjs';
import { tierName } from '../../shell/marks.mjs';

const SHORT = {
  idea: 'Idea',
  interview: 'Questions',
  spec: 'Scope',
  story: 'UX',
  ui: 'UI',
  code: 'Architecture',
  tickets: 'Tickets',
  build: 'Build',
};

export const shortName = (part) => SHORT[part] ?? partName(part);

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

function takeBack(session, fx, part) {
  const signed = part === 'spec' ? session.scopeState === 'approved' : session.signoff?.[part] === true;
  const done = stationsOf(session).some((one) => one.id === part && one.state === 'done');
  if (fx.history || session.published || !signed || !done || !['spec', 'story', 'ui', 'code'].includes(part)) {
    return null;
  }
  return button(
    `signoff:${part}`,
    () => fx.takeBack?.(part),
    { class: 'ghost', disabled: fx.saving ? true : null, title: `Open ${shortName(part)} again` },
    'Take back',
  );
}

export function frameHead(session, fx, part) {
  const designer = part === 'ui' && fx.selected && !fx.aims?.ui;
  return h(
    'header',
    { class: 'pf-headbar' },
    h('a', { class: 'back', href: '#plan', title: 'All sessions', 'aria-label': 'All sessions' }, '←'),
    planHead(session),
    h(
      'span',
      { class: 'pf-cost', title: 'What planning it cost so far' },
      `${plannerName(session.planner) ?? tierName('tier3')} · ${costOf(session)}`,
    ),
    h(
      'div',
      { class: 'pf-headbar-acts' },
      takeBack(session, fx, part),
      button(
        'history',
        () => (fx.history ? fx.historyClose?.() : fx.historyOpen?.()),
        { class: 'ghost', 'aria-pressed': String(Boolean(fx.history)) },
        'History',
      ),
      button(
        'ask-open',
        () => fx.ui?.other?.(),
        { class: 'ghost' },
        `Ask the ${AGENTS[part]?.asked ?? (designer ? 'designer' : 'planner')}`,
      ),
    ),
  );
}
