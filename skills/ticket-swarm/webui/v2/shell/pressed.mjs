const CONTROL = 'button, [role="button"], [role="menuitem"], [role="option"], select, input, summary, a';

let last = null;
const sent = new Set();
let observer = null;

const wordsOf = (el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();

const shownOf = (el) => el.closest('label') ?? el;

function mark(el) {
  el.setAttribute('data-sent', '');
  el.setAttribute('aria-busy', 'true');
}

function unmark(el) {
  el.removeAttribute('data-sent');
  el.removeAttribute('aria-busy');
}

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
  later(() => {
    last = last === el ? null : last;
  }, 0);
}

export function listenPresses(root) {
  root.addEventListener('click', onPress, true);
  root.addEventListener('change', onPress, true);
}
