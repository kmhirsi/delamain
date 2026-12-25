import { h } from './dom.mjs';

export const banner = (tone, title, lines = [], act = null, props = {}) =>
  h(
    'div',
    { class: 'banner', 'data-tone': tone, role: 'alert', ...props },
    h('div', {}, h('b', {}, title), ...[lines].flat().map((line) => h('p', {}, line))),
    act,
  );
