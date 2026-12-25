import { h } from '../../shell/dom.mjs';

export const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
export const money = (usd) => `$${usd.toFixed(2)}`;
export const percent = (share) => `${Math.round(100 * share)}%`;
export const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const total = (xs) => xs.reduce((a, b) => a + b, 0);

export const marked = (tag, { tip, ...props }, ...kids) =>
  h(tag, { ...props, 'data-tip': tip, tabindex: '0', 'aria-label': tip }, ...kids);

export function card({ id, title, extra = [], flush = false }, body) {
  return h(
    'section',
    { class: 'card', 'data-block': id, 'aria-label': title },
    h('header', {}, h('h2', {}, title), ...[extra].flat()),
    h('div', { class: flush ? 'viz-body flush' : 'viz-body' }, ...body),
  );
}

export const sec = (title, note, ...body) =>
  h('section', { class: 'sec' }, h('h2', {}, title, note ? h('small', {}, note) : null), ...body);

export const emptyText = (text) => h('p', { class: 'empty', 'data-size': 'line' }, text);

function place(tip, mark) {
  const box = mark.getBoundingClientRect();
  const own = tip.getBoundingClientRect();
  const left = Math.min(Math.max(4, box.left + box.width / 2 - own.width / 2), innerWidth - own.width - 4);
  const above = box.top - own.height - 6;
  tip.style.left = `${left}px`;
  tip.style.top = `${above < 4 ? box.bottom + 6 : above}px`;
}

export function listenTips(root, tip) {
  const show = (event) => {
    const mark = event.target.closest?.('[data-tip]');
    tip.hidden = !mark;
    if (mark) {
      tip.textContent = mark.dataset.tip;
      place(tip, mark);
    }
  };
  const hide = () => {
    tip.hidden = true;
  };
  root.addEventListener('pointerover', show);
  root.addEventListener('focusin', show);
  root.addEventListener('pointerleave', hide);
  root.addEventListener('focusout', hide);
  root.addEventListener('scroll', hide, true);
}
