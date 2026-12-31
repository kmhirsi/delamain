import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';

export const menuRow = (label, name, run) => btn(label, [icon(name), h('span', {}, label)], run, { cls: 'ghost' });

export function nameRow(row, label) {
  if (row.title !== label) {
    row.title = label;
    row.setAttribute('aria-label', label);
    row.lastElementChild.textContent = label;
  }
}

export function foldRow(run) {
  const row = menuRow('Show every step in full', 'unfold', run);
  return {
    row,
    draw(full) {
      nameRow(row, full ? 'Fold the steps again' : 'Show every step in full');
      if (row.dataset.shows !== String(full)) {
        row.dataset.shows = String(full);
        row.firstElementChild.replaceWith(icon(full ? 'fold' : 'unfold'));
      }
    },
  };
}

export function chatMenu(...rows) {
  const menu = h('div', { class: 'pet-more-menu', hidden: true }, ...rows);
  const opener = btn('More', icon('dots'), () => show(menu.hidden), { props: { 'aria-expanded': 'false' } });
  const el = h('div', { class: 'pet-more' }, opener, menu);

  function show(open) {
    menu.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
  }

  menu.addEventListener('click', () => {
    show(false);
    opener.focus();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault();
      e.stopPropagation();
      show(false);
      opener.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!el.contains(e.target)) {
      show(false);
    }
  });
  return el;
}
