import { setExtras, viewOfPart } from '../../shell/seat.mjs';

const LOAD = {
  code: () => import('../codebase/codebase.mjs'),
  story: () => import('../design/design.mjs'),
  ui: () => import('../ui/ui.mjs'),
};
const loaded = new Map();
const kept = new Map();

export function heldFor(id, part) {
  const key = `${id}:${part}`;
  if (!kept.has(key)) {
    kept.set(key, { at: null });
  }
  return kept.get(key);
}

export async function hostView(el, part, extras, { model, redraw }) {
  el.classList.add('ct-host');
  setExtras(viewOfPart(part), extras);
  if (!loaded.has(part)) {
    loaded.set(part, await LOAD[part]());
    if (!el.isConnected) {
      return;
    }
  }
  loaded.get(part).render(el, model, { redraw });
}
