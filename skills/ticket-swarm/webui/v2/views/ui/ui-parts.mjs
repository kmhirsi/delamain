// The parts the UI view draws its pages with: a section with its lead, a tile, a contrast check and a row of the
// assets. The UI lens of the Review step (SPEC 5.12) draws with them too, so the delta of a plan reads as the rules.
import { h } from '../../shell/dom.mjs';
import { NEED } from './ui-tokens.mjs';

/** A text with `code` between backticks, as nodes. */
export function rich(text) {
  return text.split('`').map((part, at) => (at % 2 === 1 ? h('code', {}, part) : part));
}

/** A list of rules, each one line. */
export const rules = (...lines) => h('ul', { class: 'ui-rules' }, ...lines.map((line) => h('li', {}, ...rich(line))));

/** A section of a page: its title, its lead and its body. Its address is `ui-<id>`. */
export function section(id, title, lead, ...body) {
  return h(
    'section',
    { class: 'ui-section', id: `ui-${id}`, 'aria-labelledby': `ui-${id}-title` },
    h('h2', { id: `ui-${id}-title` }, title),
    h('p', { class: 'ui-lead' }, ...rich(lead)),
    ...body,
  );
}

/** A tile: something shown, with its name and one line; `verdict` is `yes` or `no` for a rule of use. */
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

/** The worst contrast of one colour in `scheme`, on what it sits on, against what `need` (text or mark) asks. */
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

/** A row of the Assets: what it is, its name, one line, and its buttons. */
export const assetRow = (shown, name, text, ...actions) =>
  h(
    'li',
    {},
    h('span', { class: 'ui-asset-icon' }, shown),
    h('span', { class: 'ui-asset-text' }, h('b', {}, name), ...rich(text)),
    ...actions,
  );
