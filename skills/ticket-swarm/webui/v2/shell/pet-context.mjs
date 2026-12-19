const seen = new Map();
const listeners = new Set();

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function petSees(view, { title = '', lines = [], files = [] } = {}) {
  const next = { title, lines: lines.filter(Boolean), files: [...new Set(files.filter(Boolean))] };
  if (same(seen.get(view), next)) {
    return;
  }
  seen.set(view, next);
  for (const listener of listeners) {
    listener(view);
  }
}

export const seenOf = (view) => seen.get(view) ?? null;

export function onSeen(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
