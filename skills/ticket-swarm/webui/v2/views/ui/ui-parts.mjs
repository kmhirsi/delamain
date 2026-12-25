import { h } from '../../shell/dom.mjs';
import { NEED } from './ui-tokens.mjs';

export function rich(text) {
  return text.split('`').map((part, at) => (at % 2 === 1 ? h('code', {}, part) : part));
}

export const rules = (...lines) => h('ul', { class: 'ui-rules' }, ...lines.map((line) => h('li', {}, ...rich(line))));

export function section(id, title, lead, ...body) {
  return h(
    'section',
    { class: 'ui-section', id: `ui-${id}`, 'aria-labelledby': `ui-${id}-title` },
    h('h2', { id: `ui-${id}-title` }, title),
    h('p', { class: 'ui-lead' }, ...rich(lead)),
    ...body,
  );
}

export function tile({ show, name, text, verdict, bg, style }) {
  return h(
    'figure',
    { class: `ui-tile${verdict ? ` ${verdict}` : ''}`, 'data-bg': bg ?? null, style: style ?? null },
    h('div', { class: 'ui-show' }, show),
    h(
      'figcaption',
      {},
      h('b', {}, verdict ? h('span', { class: 'ui-verdict' }, verdict === 'yes' ? 'Do: ' : 'Do not: ') : null, name),
      ...rich(text),
    ),
  );
}

export function check(scheme, { hex, ratio, ok, on }, need) {
  const said = ratio === null ? 'not read' : `${ratio.toFixed(2)}:1`;
  const word = ok ? 'passes' : 'fails';
  return h(
    'span',
    {
      class: 'ui-check',
      'data-ok': String(ok),
      title: `${scheme}: ${said} on --${on}, its worst, ${word} as ${need} (${NEED[need]}:1)`,
    },
    h('code', {}, hex),
    h('b', {}, said),
    h('span', { class: 'ui-check-on' }, `on ${on}`),
    h('span', { class: 'ui-check-word' }, ok ? 'pass' : 'fail'),
  );
}

export const assetRow = (shown, name, text, ...actions) =>
  h(
    'li',
    {},
    h('span', { class: 'ui-asset-icon' }, shown),
    h('span', { class: 'ui-asset-text' }, h('b', {}, name), ...rich(text)),
    ...actions,
  );

export function sectionRail(view, label, groups, current, hrefOf = (id) => `#${view}/${id}`) {
  return h(
    'nav',
    { class: 'ui-rail', 'aria-label': label },
    ...groups.flatMap(([group, links]) =>
      [h('h2', { class: 'ui-label' }, group)].concat(
        links.map(([id, name]) =>
          h('a', { href: hrefOf(id), 'data-part': id, 'aria-current': id === current ? 'true' : null }, name),
        ),
      ),
    ),
  );
}

function slideTo(rail, link) {
  if (rail.dataset.at !== link.dataset.part && rail.scrollWidth > rail.clientWidth) {
    rail.dataset.at = link.dataset.part;
    const [box, at] = [rail, link].map((el) => el.getBoundingClientRect());
    rail.scrollLeft += at.left + at.width / 2 - box.left - box.width / 2;
  }
}

export function revealSection(root, view, groups, arg) {
  const ids = groups.flatMap(([, links]) => links.map(([id]) => id));
  const current = ids.includes(arg) ? arg : ids[0];
  const rail = root.querySelector('.ui-rail');
  for (const link of rail.querySelectorAll('a')) {
    if (link.dataset.part === current) {
      slideTo(rail, link);
      link.setAttribute('aria-current', 'true');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  if (root.dataset.section !== (arg ?? '')) {
    root.dataset.section = arg ?? '';
    const target = arg ? root.querySelector(`#${view}-${current}`) : root;
    target?.scrollIntoView?.({ block: 'start' });
  }
}
