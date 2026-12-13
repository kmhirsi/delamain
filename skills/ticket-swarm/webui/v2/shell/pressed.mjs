// The control that sends a request shows it from the press on: it is marked busy (`data-sent`, `aria-busy`) until
// the reply, and a second press on it does nothing. A redraw replaces the nodes: the mark moves to the new node
// with the same words.

const CONTROL = 'button, [role="button"], [role="menuitem"], [role="option"], select, input, summary, a';

/** The control of the press that is handled now; null between presses. */
let last = null;
/** The marks that wait for a reply: `{ el, tag, words }`. */
const sent = new Set();
let observer = null;

/** The words that name a control: its label, else its text. */
const wordsOf = (el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();

/** What shows the mark: the label of a checkbox, else the control. */
const shownOf = (el) => el.closest('label') ?? el;

function mark(el) {
  el.setAttribute('data-sent', '');
  el.setAttribute('aria-busy', 'true');
}

function unmark(el) {
  el.removeAttribute('data-sent');
  el.removeAttribute('aria-busy');
}

/** Moves each mark whose node left `root` to the node there with the same tag and words. */
export function remark(root) {
  for (const entry of sent) {
    if (root.contains(entry.el)) {
      continue;
    }
    const found = [...root.querySelectorAll(entry.tag)].find((el) => wordsOf(el) === entry.words);
    if (found) {
      entry.el = found;
      mark(found);
    }
  }
}

function watch() {
  if (observer || typeof MutationObserver === 'undefined') {
    return;
  }
  observer = new MutationObserver(() => remark(document.body));
  observer.observe(document.body, { childList: true, subtree: true });
}

function settle(entry) {
  unmark(entry.el);
  sent.delete(entry);
  if (sent.size === 0) {
    observer?.disconnect();
    observer = null;
  }
}

/**
 * Marks the control of the press handled now until `promise` ends, and returns `promise`. A request that no press
 * started (a key, the command box) marks nothing.
 */
export function hold(promise) {
  if (!last) {
    return promise;
  }
  const el = shownOf(last);
  const entry = { el, tag: el.tagName.toLowerCase(), words: wordsOf(el) };
  sent.add(entry);
  mark(el);
  watch();
  const done = () => settle(entry);
  promise.then(done, done);
  return promise;
}

/** A press on a control: it is the one a request of this turn belongs to. A press on a marked control is dropped. */
export function onPress(event, later = setTimeout) {
  const el = event.target.closest?.(CONTROL);
  if (!el) {
    return;
  }
  if (shownOf(el).closest('[data-sent]')) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  last = el;
  // The handlers of a press run in the same turn: after it, a request has no control.
  later(() => {
    last = last === el ? null : last;
  }, 0);
}

/** Listens for the presses of the page, before any handler of a control. */
export function listenPresses(root) {
  root.addEventListener('click', onPress, true);
  root.addEventListener('change', onPress, true);
}
