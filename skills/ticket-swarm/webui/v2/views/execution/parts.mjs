import { h, icon, menuOf as foldOf, rowOf } from '../../shell/dom.mjs';
import { hashOf } from './facts.mjs';

const drawn = new WeakMap();
const PENDING_MS = 10e3;

const held = (box) => Boolean(box.querySelector('details.menu[open]'));

export function drawParts(el, parts) {
  const old = new Map(Array.from(el.children, (box) => [box.dataset.part, box]));
  const ids = new Set(parts.map(({ id }) => id));
  for (const [id, box] of old) {
    if (!ids.has(id)) {
      box.remove();
    }
  }
  for (const [i, { id, seen, draw, update }] of parts.entries()) {
    const box = old.get(id) ?? h('div', { class: 'ex-part', 'data-part': id });
    const mark = JSON.stringify(seen ?? null);
    if (drawn.get(box) !== mark && !held(box)) {
      drawn.set(box, mark);
      box.replaceChildren(...draw().flat().filter(Boolean));
    }
    update?.(box);
    if (el.children[i] !== box) {
      el.insertBefore(box, el.children[i] ?? null);
    }
  }
}

export function press(words, { mark = null, main = false, title = null, click }) {
  const el = h(
    'button',
    { type: 'button', class: main ? 'primary' : null, title },
    mark ? icon(mark) : null,
    h('span', { class: 'cut' }, words),
  );
  el.addEventListener('click', async () => {
    el.disabled = true;
    const ran = await click();
    setTimeout(() => (el.disabled = false), ran === true ? PENDING_MS : 0);
  });
  return el;
}

export const menuOf = (rows, { mark = 'dots', title = 'More', words = null, kind = '' } = {}) => {
  const own = rows.filter(Boolean);
  const el = foldOf(
    { kind: `${words ? '' : 'kit-icon'} ${kind}`, title, name: 'ex-menu' },
    [words ?? icon(mark)],
    ...own,
  );
  el.lastElementChild?.addEventListener('click', () => {
    el.open = false;
  });
  return own.length > 0 ? el : null;
};

export const outLink = (mark, words, href) =>
  /^https?:/u.test(href ?? '')
    ? h('a', { class: 'button', href, target: '_blank', rel: 'noopener noreferrer' }, icon(mark), words)
    : null;

export function boxHead(feature, { title, n = null, say = '', menu = null }) {
  const off = { class: 'button kit-bare', href: hashOf(feature), title: 'Close (Esc)', 'aria-label': 'Close' };
  return h(
    'header',
    { class: 'ex-box-head' },
    h('div', {}, h('h2', {}, title), h('p', {}, n ? h('code', {}, `#${n}`) : null, n && say ? ' ' : '', say)),
    menu,
    h('a', off, icon('close')),
  );
}

export const whyEl = (mark, tone, words) =>
  h('div', { class: 'ex-why', 'data-tone': tone }, mark, h('span', {}, words));

export const lineEl = (mark, words, end = '', props = {}) => rowOf(props, mark, words, end);
