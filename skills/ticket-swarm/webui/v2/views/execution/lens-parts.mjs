import { h, icon } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';

export const dark = () => {
  const { theme } = document.documentElement.dataset;
  return theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

export const emptyLens = (mark, title, text) =>
  h('div', { class: 'ex-none' }, icon(mark), h('h2', {}, title), h('p', {}, text));

export const loadingLens = (words = 'Loading') => h('p', { class: 'ex-loads' }, words);

export function listEl({ title, count = '', lead = null, extra = [], foot = null }, rows) {
  return h(
    'aside',
    { class: 'ex-side kit-float' },
    h('header', {}, h('b', {}, title), h('small', {}, count)),
    ...extra.filter(Boolean),
    lead ? h('p', {}, lead) : null,
    rows.length > 0 ? h('ul', {}, ...rows) : null,
    foot,
  );
}

export const pickRow = ({ href, on, mark, name, end = '' }) =>
  h(
    'li',
    {},
    h('a', { href, 'aria-current': on ? 'true' : null }, mark, h('span', {}, h('b', {}, name)), h('small', {}, end)),
  );

const SIGNS = { new: ['+', 'green'], add: ['+', 'green'], extend: ['+', 'blue'], remove: ['−', 'red'] };

export function agreedRow({ change, name, say = '', note = '', built }, pick) {
  const [sign, tone] = SIGNS[change] ?? ['~', 'amber'];
  const row = h(
    'button',
    { type: 'button', title: note, 'aria-pressed': 'false' },
    stateMark(built ? 'done' : 'todo', built ? 'built' : 'not built yet'),
    h('span', {}, h('b', {}, name), say ? h('small', {}, say) : null),
    h('i', { 'data-tone': tone }, sign),
  );
  row.addEventListener('click', pick);
  return h('li', {}, row);
}

const picture = (file) => h('img', { src: file.url, alt: '', draggable: 'false' });

const ratio = (event, box) => Math.max(0, Math.min(100, ((event.clientX - box.left) / box.width) * 100));

export function swipe(before, after, [was, now] = ['Before', 'After']) {
  if (!before || !after) {
    return h(
      'div',
      { class: 'ex-swipe' },
      picture(before ?? after),
      h('b', { 'data-side': 'b' }, before ? was : 'New'),
    );
  }
  const slider = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': `${was} and ${now}` });
  const el = h(
    'div',
    { class: 'ex-swipe', 'data-pair': '' },
    picture(after),
    h('div', {}, picture(before)),
    h('i', {}),
    h('b', { 'data-side': 'a' }, was),
    h('b', { 'data-side': 'b' }, now),
    slider,
  );
  const put = (at) => {
    el.style.setProperty('--at', `${at}%`);
    slider.value = String(at);
  };
  put(50);
  slider.addEventListener('input', () => put(Number(slider.value)));
  const move = (event) => put(ratio(event, el.getBoundingClientRect()));
  el.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    slider.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
    move(event);
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true });
  });
  return el;
}

export const sidesOf = (label, items) =>
  h(
    'nav',
    { class: 'seg ex-sides', 'aria-label': label },
    ...items.map(({ words, href, on, mark = null }) =>
      h('a', { href, title: words, 'aria-current': on ? 'page' : null }, mark ? icon(mark) : null, words),
    ),
  );
