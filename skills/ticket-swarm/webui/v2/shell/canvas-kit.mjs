import { h, icon } from './dom.mjs';

export function iconButton(mark, name, act, disabled = false) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name, disabled }, icon(mark));
  el.addEventListener('click', act);
  return el;
}

export function closeMenus(root) {
  const open = () => root.querySelector('details.menu[open]');
  root.addEventListener('pointerdown', (e) => {
    const menu = open();
    if (menu && !menu.contains(e.target)) {
      menu.open = false;
    }
  });
  root.addEventListener('keydown', (e) => {
    const menu = open();
    if (e.key === 'Escape' && menu) {
      e.stopPropagation();
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
}

export function boxHead(title, { href, off, mark = null, tag = null }) {
  return h(
    'header',
    { class: 'kit-head' },
    mark ? icon(mark) : null,
    h('h2', {}, title, tag ? h('span', { class: 'kit-tag' }, tag) : null),
    h('a', { class: 'button kit-bare', href, title: off, 'aria-label': off }, icon('close')),
  );
}

export const kitRow = (mark, words, end) => h('div', { class: 'kit-row' }, icon(mark), h('span', {}, words), end);

export function segOf(label, items, props = {}) {
  if (items.length < 2) {
    return null;
  }
  const buttons = items.map(({ mark, words = null, name, title, on, act, disabled = false, late = 0, data = {} }) => {
    const said =
      late > 0
        ? `${name}. ${late} ${late === 1 ? 'story' : 'stories'} captured earlier than the others`
        : (title ?? name);
    const el = h('button', { type: 'button', 'aria-label': title ? name : said, title: said, disabled });
    el.append(...[mark ? icon(mark) : null, words].filter(Boolean));
    el.setAttribute('aria-pressed', String(on));
    Object.assign(el.dataset, data, late > 0 ? { gap: String(late) } : {});
    el.addEventListener('click', act);
    return el;
  });
  return h('span', { class: 'seg', role: 'group', 'aria-label': label, ...props }, ...buttons);
}

export const foldEl = (props, { mark, title, count = '' }, ...rows) =>
  h('details', props, h('summary', {}, icon(mark), h('b', {}, title), h('small', {}, String(count))), ...rows);

export function foldOf(state, { id, tone = null, ...head }, ...rows) {
  const shown = rows.flat().filter(Boolean);
  if (shown.length === 0) {
    return null;
  }
  const el = foldEl(
    { class: 'kit-fold', name: 'kit-fold', open: state.part === id, 'data-part': id, 'data-tone': tone },
    head,
    ...shown,
  );
  el.addEventListener('toggle', () => {
    if (el.open) {
      state.part = id;
    } else if (state.part === id && el.isConnected) {
      state.part = null;
    }
  });
  return el;
}
