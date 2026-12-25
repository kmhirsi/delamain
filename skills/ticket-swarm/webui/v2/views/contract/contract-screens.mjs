import { h, icon } from '../../shell/dom.mjs';
import { swipe } from '../execution/lens-parts.mjs';

const SAME = 'Same';

const fileOf = (url) => (url ? { url } : null);

const itemOf = (id) => String(id).replace(/^screen\//u, '');

const deviceOf = (target) => (target === 'web-mobile' ? 'phone' : 'desktop');

function pickEl({ id, name, target, before, after, say, tone }, on, choose) {
  const shot = after ?? before;
  const el = h(
    'button',
    { type: 'button', 'data-screen': itemOf(id), 'data-row': id, 'data-target': target, 'aria-pressed': String(on) },
    h('span', { class: 'ct-thumb' }, shot ? h('img', { src: shot, alt: '', loading: 'lazy' }) : icon(deviceOf(target))),
    h('span', {}, h('b', {}, name), say ? h('small', { 'data-tone': tone }, say) : null),
    icon(deviceOf(target)),
  );
  el.addEventListener('click', () => choose(id));
  return h('li', {}, el);
}

function shownOf({ name, target, before, after, words, say }) {
  const picture =
    before || after
      ? swipe(fileOf(before), fileOf(after), words)
      : h('p', { class: 'empty', 'data-size': 'line' }, 'No picture of this screen yet.');
  return [
    h('div', { class: 'ex-pair' }, picture),
    h('figcaption', { 'data-target': target }, h('b', {}, name), say ? ` · ${say}` : null),
  ];
}

export function screensSection({ rows, picked, pick }) {
  const shown = h('figure', { class: 'ct-shot' });
  const el = h('div', { class: 'ct-screens' });
  const show = (id) => {
    const row = rows.find((one) => one.id === id) ?? rows[0];
    for (const button of el.querySelectorAll('[data-row]')) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-row') === row.id));
    }
    shown.replaceChildren(...shownOf(row));
  };
  const choose = (id) => {
    show(id);
    pick?.(id);
  };
  const at = (rows.find(({ id }) => id === picked) ?? rows[0])?.id;
  const listOf = (own) => h('ul', {}, ...own.map((row) => pickEl(row, row.id === at, choose)));
  const same = rows.filter(({ say }) => say === SAME);
  const moved = rows.filter(({ say }) => say !== SAME);
  if (rows.length === 0) {
    el.append(h('p', { class: 'empty', 'data-size': 'line' }, 'No screen to show yet.'));
    return el;
  }
  el.append(
    h(
      'nav',
      { class: 'ct-shots', 'aria-label': 'Screens of this feature' },
      moved.length > 0 ? listOf(moved) : null,
      same.length > 0
        ? h(
            'details',
            { open: moved.length === 0 || same.some(({ id }) => id === at) },
            h('summary', {}, same.length === 1 ? '1 screen looks the same' : `${same.length} screens look the same`),
            listOf(same),
          )
        : null,
    ),
    shown,
  );
  show(at);
  return el;
}
