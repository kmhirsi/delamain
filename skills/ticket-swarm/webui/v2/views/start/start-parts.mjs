import { banner } from '../../shell/banner.mjs';
import { h, icon } from '../../shell/dom.mjs';

export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function minutes(ms) {
  const seconds = Math.round((ms ?? 0) / 1000);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  return `${Math.round(seconds / 60)} min`;
}

export const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

export function button(words, click, { primary = false, quiet = false, disabled = false, busy = false, act } = {}) {
  const cls = [primary && 'primary', quiet && 'ghost'].filter(Boolean).join(' ');
  const el = h(
    'button',
    {
      type: 'button',
      class: cls || null,
      disabled: disabled || busy,
      'aria-busy': busy ? 'true' : null,
      'data-act': act,
    },
    busy ? h('span', { class: 'spinner' }) : null,
    words,
  );
  el.addEventListener('click', () => !el.disabled && click());
  return el;
}

export const acts = (...items) => h('div', { class: 'su-acts' }, ...items);

export const lead = (...words) => h('p', { class: 'su-lead' }, ...words);

export const heading = (words) => h('h2', { class: 'su-title', tabindex: '-1' }, words);

export const facts = (...words) =>
  h('ul', { class: 'su-facts' }, ...words.filter(Boolean).map((one) => h('li', { class: 'chip' }, one)));

const MARKS = { ok: 'check', bad: 'close', soft: 'need' };

export function mark(state) {
  if (state === 'busy') {
    return h('span', { class: 'spinner' });
  }
  return h('span', { class: 'su-mark', 'data-state': state }, MARKS[state] ? icon(MARKS[state]) : null);
}

export const oops = (title, words, act = null) => banner('red', title, words, act, { class: 'banner su-oops' });
