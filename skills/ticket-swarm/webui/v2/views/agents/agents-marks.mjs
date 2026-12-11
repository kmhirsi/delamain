// The small marks of the Agents view: an icon, the logo of a Provider, the label of a model and a chip. The styles
// are in `agents.css`. The import has no DOM access.
import { h, icon, s } from '../../shell/dom.mjs';
import { modelName } from '../../shell/marks.mjs';

// Icons on a 16 px grid. Fixed texts, not data.
const PATHS = {
  plus: '<path d="M8 3v10M3 8h10"/>',
  chev: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  spark: '<path d="M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4z"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  merge:
    '<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="8.5" r="1.5"/><path d="M4 5v6M4 5c0 2.5 2.5 3.5 6.5 3.5"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  eye: '<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.75"/>',
  branch:
    '<circle cx="4" cy="3.25" r="1.5"/><circle cx="4" cy="12.75" r="1.5"/><circle cx="12" cy="5.25" r="1.5"/><path d="M4 4.75v6.5M12 6.75c0 2.5-3 2.75-8 3.5"/>',
  stop: '<circle cx="8" cy="8" r="6.25"/><path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5"/>',
  person: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.5-3 2.5-4 5-4s4.5 1 5 4"/>',
  gear: '<circle cx="8" cy="8" r="2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  alert: '<path d="M8 2 14.5 13.5h-13zM8 6.5V10M8 11.9v.2"/>',
  skip: '<circle cx="8" cy="8" r="6.25"/><path d="M5 8h6"/>',
  done: '<circle cx="8" cy="8" r="6.25"/><path d="M5.25 8.25l2 2 3.5-4"/>',
};

/** The icon `name` in the current colour, or in the colour `tone`. */
export function glyph(name, tone = null) {
  const svg = s('svg', { class: tone ? `i c-${tone}` : 'i', viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  svg.innerHTML = PATHS[name];
  return svg;
}

/** The logo of the Provider `{ id, displayName }`: the file its owner publishes, with its name. */
export function plogo(provider) {
  const el = icon(`provider-${provider.id}`);
  el.setAttribute('class', 'plogo');
  el.setAttribute('title', provider.displayName);
  if (el.tagName.toLowerCase() === 'img') {
    el.setAttribute('alt', provider.displayName);
    el.removeAttribute('aria-hidden');
  }
  return el;
}

/** The label of the model of `tier`, with its name in the `models` of a Provider; `human`: a person. */
export function pill(tier, models) {
  if (tier === 'human') {
    return h('span', { class: 'mp', title: 'A person does this' }, glyph('person'), 'Human');
  }
  return h('span', { class: `mp ${tier}` }, modelName(tier, models));
}

/** A chip with `text`, in the colour `tone` when it has one. */
export const chip = (text, tone = null, ...before) =>
  h('span', { class: 'chip', style: tone ? `--c:var(--${tone})` : null }, ...before, text);

export const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
export const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;
