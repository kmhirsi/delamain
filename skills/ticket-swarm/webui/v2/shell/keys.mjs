import { keyAction } from './commands.mjs';
import { seatOf } from './seat.mjs';

const CHORD_MS = 1500;
const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file']);

export const inTextField = (el) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.matches('textarea, select') ||
    (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)));

function keyOf(e) {
  if (e.altKey || e.metaKey || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    return null;
  }
  return e.ctrlKey ? `ctrl+${e.key}` : e.key;
}

function isNative(action, target) {
  if (!(target instanceof Element)) {
    return false;
  }
  if (action === 'open') {
    return target.matches('a[href], button, summary');
  }
  return action === 'pause' && target.matches('button, summary, input, [role="button"]');
}

const OPEN_MENU = '[popover]:not([popover="manual"]):popover-open';
const closesMenu = (key) => key === 'Escape' && document.querySelector(OPEN_MENU) !== null;

export function listenKeys({ view, busy, perform }) {
  let chord = 0;
  addEventListener('keydown', (e) => {
    const key = keyOf(e);
    if (key === null || e.defaultPrevented || busy() || inTextField(e.target) || closesMenu(key)) {
      return;
    }
    const second = Date.now() - chord < CHORD_MS ? keyAction(['g', key], view()) : null;
    chord = 0;
    if (!second && key.toLowerCase() === 'g') {
      chord = Date.now();
      return;
    }
    const letter = view() === 'inbox' && !e.repeat && /^[a-z]$/iu.test(key) ? `answer:${key.toUpperCase()}` : null;
    const action = second ?? keyAction([key], view(), seatOf().view) ?? letter;
    if (action === 'accept' && e.repeat) {
      return;
    }
    if (action && !isNative(action, e.target) && perform(action)) {
      e.preventDefault();
    }
  });
}

const NODES = ':is(.mini, .node, .ex-card[href], .ex-link, .ex-past)';
const GROUPS = '.graph, .loose, .ex-stage[data-at="in"], .ex-canvas[data-open="false"] .ex-world';

const nodesOf = (group) => [...group.querySelectorAll(NODES)];

function along(group, node, direction) {
  if (group.matches('.loose')) {
    const all = nodesOf(group);
    return [all[all.indexOf(node) + (direction === 'right' ? 1 : -1)]];
  }
  const [own, other] = direction === 'right' ? ['from', 'to'] : ['to', 'from'];
  const edges = group.querySelectorAll(`path[data-${own}="${node.dataset.n ?? 0}"]`);
  return Array.from(edges, (edge) => {
    const n = edge.getAttribute(`data-${other}`);
    return group.querySelector(n === '0' ? '.mini.fold' : `${NODES}[data-n="${n}"]`);
  })
    .filter(Boolean)
    .toSorted((a, b) => Math.abs(a.offsetTop - node.offsetTop) - Math.abs(b.offsetTop - node.offsetTop));
}

function across(root, node, direction) {
  const group = node.closest(GROUPS);
  const step = direction === 'down' ? 1 : -1;
  const column = nodesOf(group)
    .filter((other) => other.offsetLeft === node.offsetLeft)
    .toSorted((a, b) => a.offsetTop - b.offsetTop);
  const next = column[column.indexOf(node) + step];
  if (next) {
    return next;
  }
  const groups = [...root.querySelectorAll(GROUPS)];
  const near = groups[groups.indexOf(group) + step];
  return near ? nodesOf(near).at(step === 1 ? 0 : -1) : null;
}

export function moveFocus(root, direction) {
  const node = document.activeElement?.closest(NODES);
  const group = node?.closest(GROUPS);
  if (!group || !root.contains(group)) {
    const [first] = [...root.querySelectorAll(GROUPS)].flatMap(nodesOf);
    first?.focus();
    return Boolean(first);
  }
  const next = ['up', 'down'].includes(direction) ? across(root, node, direction) : along(group, node, direction)[0];
  next?.focus();
  return true;
}

export function focusMark(root) {
  const el = document.activeElement;
  if (!el || !root.contains(el)) {
    return null;
  }
  if (el.dataset.n && el.matches(NODES)) {
    return `${NODES}[data-n="${el.dataset.n}"]`;
  }
  if (el.dataset.item) {
    return `[data-item="${CSS.escape(el.dataset.item)}"]`;
  }
  if (el.dataset.answer) {
    return `[data-answer="${el.dataset.answer}"]`;
  }
  if (el.dataset.filter) {
    return `[data-filter="${el.dataset.filter}"]`;
  }
  const href = el.getAttribute('href');
  return href ? `a[href="${CSS.escape(href)}"]` : null;
}
