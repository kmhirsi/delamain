import { h } from '../../shell/dom.mjs';
import { contextsOf, runningOf } from './facts.mjs';

const NAME = 'Delamain';

export function cueOf(model, open = null) {
  const contexts = contextsOf(model ?? {});
  const atWork = contexts.filter(({ working }) => working);
  const lead = atWork.find(({ feature }) => feature.n === open) ?? atWork[0];
  return {
    working: Boolean(lead),
    running: runningOf(contexts),
    title: lead ? `● ${lead.feature.done}/${lead.feature.total} ${lead.feature.title ?? ''}`.trim() : NAME,
  };
}

export function drawCue(model, open = null, rail = document.querySelector('.activity a[href="#map"]')) {
  const { working, running, title } = cueOf(model, open);
  document.title = title;
  if (!rail) {
    return;
  }
  rail.toggleAttribute('data-running', working);
  const words = working && running > 0 ? `Execution, ${running} running` : 'Execution';
  rail.title = words;
  rail.setAttribute('aria-label', words);
  let badge = rail.querySelector('.ex-badge');
  if (!badge) {
    badge = h('span', { class: 'ex-badge', 'aria-hidden': 'true' });
    rail.append(badge);
  }
  badge.textContent = String(running);
  badge.hidden = !working || running === 0;
}
