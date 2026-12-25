const NAMED = ['data-item', 'data-key', 'data-field', 'data-screen', 'id', 'name', 'aria-label'];
const kept = new WeakMap();

const holds = (box, el) => {
  for (let at = el; at; at = at.parentElement) {
    if (at === box) {
      return true;
    }
  }
  return false;
};

function pathIn(box, el) {
  const path = [];
  for (let at = el; at !== box; at = at.parentElement) {
    path.unshift([...at.parentElement.children].indexOf(at));
  }
  return path;
}

const follow = (box, path) => path.reduce((at, i) => at?.children[i], box);

export function watchPlace(root) {
  const place = { tops: new Map(), focus: null };
  kept.set(root, place);
  root.addEventListener('scroll', ({ target }) => place.tops.set(target, target.scrollTop), true);
  root.addEventListener('focusin', ({ target }) => {
    place.focus = target;
  });
  root.addEventListener('focusout', ({ target }) => {
    setTimeout(() => {
      if (place.focus === target) {
        place.focus = null;
      }
    }, 0);
  });
}

const topNow = (root) => root.scrollTop || (kept.get(root)?.tops.get(root) ?? 0);

export const notePlace = (root) => kept.get(root)?.tops.set(root, root.scrollTop || 0);

export function scrollHome(root) {
  root.scrollTop = 0;
  notePlace(root);
}

function focusAgain(was, next, at) {
  const name = NAMED.find((one) => at.getAttribute(one));
  const same = (one) => one.getAttribute(name) === at.getAttribute(name);
  const named = name ? [...next.querySelectorAll(at.tagName.toLowerCase())].find(same) : null;
  const found = named ?? follow(next, pathIn(was, at));
  const { selectionStart: from, selectionEnd: to } = at;
  found?.focus?.({ preventScroll: true });
  if (typeof from === 'number') {
    found?.setSelectionRange?.(from, to);
  }
}

const edgeOf = (el) => el?.getBoundingClientRect?.().top ?? 0;
const depthOf = (root, el) => edgeOf(el) - edgeOf(root) + (root.scrollTop || 0);

export function keepPlace(root, was) {
  const place = kept.get(root) ?? { tops: new Map(), focus: null };
  const top = topNow(root);
  const inner = [...place.tops]
    .filter(([el, at]) => at > 0 && was && el !== was && holds(was, el))
    .map(([el, at]) => [pathIn(was, el), at]);
  const active = globalThis.document?.activeElement;
  const lost = !active || active === globalThis.document?.body || (was !== null && holds(was, active));
  const focus = lost && was && place.focus && holds(was, place.focus) ? place.focus : null;
  const below = was?.nextElementSibling ?? null;
  const depth = below ? depthOf(root, below) : 0;
  return (next) => {
    let now = top;
    if (next && next !== was) {
      if (below && next.nextElementSibling === below && depth <= top) {
        now += depthOf(root, below) - depth;
      }
      if (focus) {
        focusAgain(was, next, focus);
      }
      place.tops.clear();
      for (const [path, at] of inner) {
        const el = follow(next, path);
        if (el) {
          el.scrollTop = at;
          place.tops.set(el, at);
        }
      }
    }
    if ((root.scrollTop || 0) !== now) {
      root.scrollTop = now;
    }
    place.tops.set(root, now);
  };
}
