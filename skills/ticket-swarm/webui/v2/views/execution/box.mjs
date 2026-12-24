import { drawParts } from './parts.mjs';
import { grow } from './motion.mjs';

function leave(el, cardAt) {
  if (el.hidden || el.leaving) {
    return;
  }
  const end = () => {
    el.hidden = true;
    el.leaving = null;
    delete el.dataset.n;
    el.replaceChildren();
  };
  const out = grow(el, cardAt(el.dataset.n), true);
  if (!out) {
    end();
    return;
  }
  el.leaving = out;
  out.addEventListener('finish', end);
}

export function drawBox(el, open, cardAt) {
  if (!open) {
    leave(el, cardAt);
    return;
  }
  el.leaving?.cancel();
  el.leaving = null;
  const id = String(open.n);
  const fresh = el.dataset.n !== id;
  if (fresh) {
    el.dataset.n = id;
    el.hidden = false;
    el.replaceChildren();
    el.scrollTop = 0;
  }
  el.setAttribute('aria-label', open.name);
  drawParts(el, open.parts());
  if (fresh) {
    grow(el, cardAt(id));
  }
}
