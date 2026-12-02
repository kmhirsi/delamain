// The keys of Web UI v2 on the page: no key acts in a text field; the arrows move the focus between the nodes of
// a graph. `commands.mjs` says what each key does.
import { keyAction } from './commands.mjs';

/** How long `G` waits for its second key. */
const CHORD_MS = 1500;
const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file']);

const inTextField = (el) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.matches('textarea, select') ||
    (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)));

/** The key as `keyAction` reads it, or null for one the browser keeps. */
function keyOf(e) {
  if (e.altKey || e.metaKey || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    return null;
  }
  return e.ctrlKey ? `ctrl+${e.key}` : e.key;
}

/** A focused control keeps its own `Enter` and `Space`. */
function isNative(action, target) {
  if (!(target instanceof Element)) {
    return false;
  }
  if (action === 'open') {
    return target.matches('a[href], button, summary');
  }
  return action === 'pause' && target.matches('button, summary');
}

/**
 * Calls `perform(action)` for each key that has one in the view; a false result leaves the key to the browser.
 * @param {{ view: () => string, busy: () => boolean, perform: (action: string) => boolean }} page
 */
export function listenKeys({ view, busy, perform }) {
  let chord = 0;
  addEventListener('keydown', (e) => {
    const key = keyOf(e);
    if (key === null || e.defaultPrevented || busy() || inTextField(e.target)) {
      return;
    }
    const second = Date.now() - chord < CHORD_MS ? keyAction(['g', key], view()) : null;
    chord = 0;
    if (!second && key.toLowerCase() === 'g') {
      chord = Date.now();
      return;
    }
    // In the inbox, any other letter is the key of an answer button. A held key answers once.
    const letter = view() === 'inbox' && !e.repeat && /^[a-z]$/iu.test(key) ? `answer:${key.toUpperCase()}` : null;
    const action = second ?? keyAction([key], view()) ?? letter;
    // A held `Y` accepts one answer.
    if (action === 'accept' && e.repeat) {
      return;
    }
    if (action && !isNative(action, e.target) && perform(action)) {
      e.preventDefault();
    }
  });
}

/** A node of a graph, mini or full. */
const NODES = ':is(.mini, .node)';

const nodesOf = (group) => [...group.querySelectorAll(NODES)];

/** The nodes that an edge joins with `node` on the side `direction`, the nearest row first. */
function along(group, node, direction) {
  if (group.matches('.loose')) {
    const all = nodesOf(group);
    return [all[all.indexOf(node) + (direction === 'right' ? 1 : -1)]];
  }
  const [own, other] = direction === 'right' ? ['from', 'to'] : ['to', 'from'];
  // The folded node has no number; its edges carry 0.
  const edges = group.querySelectorAll(`path[data-${own}="${node.dataset.n ?? 0}"]`);
  return Array.from(edges, (edge) => {
    const n = edge.getAttribute(`data-${other}`);
    return group.querySelector(n === '0' ? '.mini.fold' : `${NODES}[data-n="${n}"]`);
  })
    .filter(Boolean)
    .toSorted((a, b) => Math.abs(a.offsetTop - node.offsetTop) - Math.abs(b.offsetTop - node.offsetTop));
}

/** The node above or below in the column; past its end, the next graph. */
function across(root, node, direction) {
  const group = node.closest('.graph, .loose');
  const step = direction === 'down' ? 1 : -1;
  const column = nodesOf(group)
    .filter((other) => other.offsetLeft === node.offsetLeft)
    .toSorted((a, b) => a.offsetTop - b.offsetTop);
  const next = column[column.indexOf(node) + step];
  if (next) {
    return next;
  }
  const groups = [...root.querySelectorAll('.graph, .loose')];
  const near = groups[groups.indexOf(group) + step];
  return near ? nodesOf(near).at(step === 1 ? 0 : -1) : null;
}

/** Moves the focus from its node in `direction`; with no node in focus, to the first one. */
export function moveFocus(root, direction) {
  const node = document.activeElement?.closest(NODES);
  if (!node || !root.contains(node)) {
    const first = root.querySelector(NODES);
    first?.focus();
    return Boolean(first);
  }
  const next = ['up', 'down'].includes(direction)
    ? across(root, node, direction)
    : along(node.closest('.graph, .loose'), node, direction)[0];
  next?.focus();
  return true;
}

/** A selector that finds the focused element of `root` again after a new draw, or null. */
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
