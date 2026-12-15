// The parts all charts of the Insights view share: the number formats, the card with its chart or table view, and
// the tooltip.
import { h } from '../../shell/dom.mjs';

export const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
export const money = (usd) => `$${usd.toFixed(2)}`;
export const percent = (share) => `${Math.round(100 * share)}%`;
export const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const total = (xs) => xs.reduce((a, b) => a + b, 0);

/** A mark with a tooltip: a pointer or the keyboard shows it. */
export const marked = (tag, { tip, ...props }, ...kids) =>
  h(tag, { ...props, 'data-tip': tip, tabindex: '0', 'aria-label': tip }, ...kids);

function cellsOf(row) {
  return row.map((cell, i) => h(i === 0 ? 'th' : 'td', { scope: i === 0 ? 'row' : null }, String(cell)));
}

export function table(head, rows) {
  const names = head.map((name) => h('th', { scope: 'col' }, name));
  const lines = rows.map((row) => h('tr', {}, ...cellsOf(row)));
  return h('table', { class: 'viz-table' }, h('thead', {}, h('tr', {}, ...names)), h('tbody', {}, ...lines));
}

export function card({ id, title, extra = null }, body) {
  return h(
    'section',
    { class: 'viz-card', 'data-block': id, 'aria-label': title },
    h('header', {}, h('h2', {}, title), extra),
    h('div', { class: 'viz-body' }, ...body),
  );
}

export const emptyText = (text) => h('p', { class: 'empty', 'data-size': 'line' }, text);

/**
 * A card with the chart of a block, or its table when `tables` is true. `empty` says there is no data.
 * @param {{ id: string, title: string, extra?: Node, empty: boolean, chart: () => Node[], head: string[],
 *   rows: () => unknown[][] }} block
 * @param {boolean} tables
 */
export function blockOf({ empty, chart, head, rows, ...top }, tables) {
  if (empty) {
    return card({ ...top, extra: null }, [emptyText('No data in this range.')]);
  }
  return tables ? card({ ...top, extra: null }, [table(head, rows())]) : card(top, chart());
}

/** Puts the box `tip` above the mark, or below it when there is no room. */
function place(tip, mark) {
  const box = mark.getBoundingClientRect();
  const own = tip.getBoundingClientRect();
  const left = Math.min(Math.max(4, box.left + box.width / 2 - own.width / 2), innerWidth - own.width - 4);
  const above = box.top - own.height - 6;
  tip.style.left = `${left}px`;
  tip.style.top = `${above < 4 ? box.bottom + 6 : above}px`;
}

/** The tooltip of the page: one box that goes to the mark under the pointer or with the focus. */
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
