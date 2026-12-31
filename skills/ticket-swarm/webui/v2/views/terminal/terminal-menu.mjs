import { h, icon } from '../../shell/dom.mjs';

const EDGE = 8;

function place(menu, anchor) {
  const box = menu.getBoundingClientRect();
  const at = anchor instanceof Element ? anchor.getBoundingClientRect() : { ...anchor, right: anchor.left };
  const left = Math.min(at.left, innerWidth - box.width - EDGE);
  const below = at.bottom + EDGE / 2;
  const top = below + box.height > innerHeight - EDGE ? at.top - box.height - EDGE / 2 : below;
  menu.style.left = `${Math.max(EDGE, left)}px`;
  menu.style.top = `${Math.max(EDGE, top)}px`;
}

function walk(menu, event) {
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    menu.hidePopover();
    return;
  }
  const rows = [...menu.querySelectorAll('[role^="menuitem"]')];
  const at = rows.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
  if (to !== undefined) {
    event.preventDefault();
    rows.at(to % rows.length)?.focus();
  }
}

export function openMenu({ host, anchor, label, rows, closed = () => {} }) {
  const menu = h('div', { class: 'popover tm-menu', popover: 'auto', role: 'menu', 'aria-label': label });
  const close = () => menu.hidePopover();
  menu.append(
    ...rows.filter(Boolean).map((row) => {
      if (row instanceof Element) {
        return row;
      }
      if (row.head) {
        return h('div', { class: 'tm-menu-head' }, row.head);
      }
      const { mark = null, words, detail = null, keys = null, act, pressed = null, end = null } = row;
      const button = h(
        'button',
        {
          type: 'button',
          class: 'ghost tm-row',
          role: pressed === null ? 'menuitem' : 'menuitemcheckbox',
          'aria-checked': pressed === null ? null : String(pressed),
        },
        typeof mark === 'string' ? icon(mark) : (mark ?? h('span', { class: 'tm-glyph' })),
        h('span', { class: 'tm-row-words' }, words, detail && h('small', {}, detail)),
        keys && h('kbd', {}, keys),
        pressed && icon('check'),
      );
      button.addEventListener('click', () => {
        close();
        act();
      });
      return end ? h('div', { class: 'tm-row-pair' }, button, end(close)) : button;
    }),
  );
  menu.addEventListener('keydown', (event) => walk(menu, event));
  menu.addEventListener('toggle', ({ newState }) => {
    if (newState === 'closed') {
      menu.remove();
      closed();
    }
  });
  host.append(menu);
  menu.showPopover();
  place(menu, anchor);
  menu.querySelector('[role^="menuitem"]')?.focus({ preventScroll: true });
  return close;
}
