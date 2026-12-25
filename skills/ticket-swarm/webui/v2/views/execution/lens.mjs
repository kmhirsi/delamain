import { hashOf } from './facts.mjs';
import { LENSES } from './head.mjs';
import { demoLens } from './lens-demo.mjs';
import { seatLens } from './lens-seat.mjs';
import { turn } from './motion.mjs';

const DRAW = { story: seatLens('story'), ui: seatLens('ui'), code: seatLens('code'), demo: demoLens };

export function drawLens(el, lens, context, tools) {
  if (!lens) {
    if (!el.hidden) {
      el.hidden = true;
      delete el.dataset.seen;
      delete el.dataset.lens;
      el.replaceChildren();
    }
    return;
  }
  const { feature } = context;
  const { at, query } = tools;
  const link = (more) => hashOf(feature, { ...query, lens, at: at === 'pr' ? null : at, proof: null, ...more });
  const { seen, draw, after } = DRAW[lens](context, { ...tools, link });
  const now = JSON.stringify([lens, feature.n, seen]);
  if (el.dataset.seen === now) {
    after?.(el);
    return;
  }
  const fresh = el.dataset.lens !== lens;
  Object.assign(el.dataset, { seen: now, lens });
  el.hidden = false;
  el.setAttribute('aria-label', LENSES.find(({ id }) => id === lens).name);
  el.replaceChildren(...draw().filter(Boolean));
  after?.(el);
  if (fresh) {
    turn(el);
  }
}
