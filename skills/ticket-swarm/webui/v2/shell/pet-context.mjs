const seen = new Map();
const listeners = new Set();

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const unique = (list) => [...new Set((list ?? []).filter(Boolean).map(String))];
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function detailOf(lines, files) {
  if (files.length && !lines.length) {
    return count(files.length, 'file', 'files');
  }
  return lines.length ? count(lines.length, 'line', 'lines') : 'Nothing now';
}

function itemOf(item) {
  const lines = unique(item.lines);
  const files = unique(item.files);
  return {
    id: String(item.id),
    icon: item.icon ?? (files.length && !lines.length ? 'file' : 'eye'),
    label: String(item.label ?? ''),
    detail: String(item.detail || detailOf(lines, files)),
    lines,
    files,
    off: item.off === true,
  };
}

function plainItems(lines, files) {
  return [
    lines.some(Boolean) ? { id: 'shown', icon: 'eye', label: 'What the page shows', lines } : null,
    files.some(Boolean) ? { id: 'files', icon: 'file', label: 'Files of the page', files } : null,
  ];
}

export function seenFrom({ title = '', items = null, lines = [], files = [] } = {}) {
  return {
    title: String(title ?? ''),
    items: (items ?? plainItems(lines, files)).filter(Boolean).map(itemOf),
  };
}

export function petSees(view, given = {}) {
  const next = seenFrom(given);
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
