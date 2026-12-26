import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';

const list = (value) => (Array.isArray(value) ? value : []);

export function waitBox(session, { title, line, act = 'searching' }) {
  const files = list(session.reading?.last);
  return h(
    'div',
    { class: 'pf-wait' },
    orb({ role: 'planner', model: 'tier3', size: 96, act }),
    h('b', {}, title),
    h('span', {}, line),
    h(
      'ul',
      { 'data-reading': '', 'aria-label': 'Files the planner reads' },
      ...files.map((file) => h('li', {}, h('code', {}, file))),
    ),
  );
}
