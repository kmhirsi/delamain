function fill(el, props, kids) {
  for (const [name, value] of Object.entries(props)) {
    if (value !== null && value !== undefined && value !== false) {
      el.setAttribute(name, value === true ? '' : value);
    }
  }
  el.append(...kids.filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return el;
}

export const h = (tag, props = {}, ...kids) => fill(document.createElement(tag), props, kids);

export const menuOf = ({ kind, title, name = null }, label, ...rows) =>
  h(
    'details',
    { class: `menu ${kind}`, name },
    h('summary', { title, 'aria-label': title }, ...label),
    h('div', {}, ...rows),
  );

export const rowOf = (props, mark, words, end, ...more) =>
  h('li', props, mark, h('span', { class: 'cut' }, words), h('small', {}, end), ...more);

const FIELDS = 'input, textarea, select';

export function redrawn(root, ...kids) {
  const old = root.contains(document.activeElement) ? document.activeElement : null;
  const at = old?.matches(FIELDS) ? [...root.querySelectorAll(FIELDS)].indexOf(old) : -1;
  const { selectionStart = null, selectionEnd = null } = old ?? {};
  root.replaceChildren(...kids);
  const again = at === -1 ? null : root.querySelectorAll(FIELDS)[at];
  if (again?.tagName !== old?.tagName || again?.type !== old?.type) {
    return;
  }
  again?.focus({ preventScroll: true });
  if (selectionStart !== null) {
    again?.setSelectionRange(selectionStart, selectionEnd);
  }
}

export const labelled = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

export const titledList = (props, items) =>
  h('ul', props, ...items.map(([attrs, title, words]) => h('li', attrs, h('b', {}, title), h('p', {}, words))));

export const s = (tag, props = {}, ...kids) =>
  fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

export const ICONS = {
  structure: ['M2.75 2.5h4.5v3.75h-4.5z', 'M8.75 9.75h4.5v3.75h-4.5z', 'M5 6.25v3.4c0 1.1.9 2 2 2h1.75'],
  stories: [
    'M4 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    'M12 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    'M5.5 12h3.25a2 2 0 0 0 0-4h-1.5a2 2 0 0 1 0-4h3.25',
  ],
  quality: ['M1.75 8.5h2.75l1.75-5 3.25 9.5 1.75-4.5h3'],
  security: ['M8 1.75 13 3.6v4.15c0 3-2 5.25-5 6.5-3-1.25-5-3.5-5-6.5V3.6z', 'M5.75 8 7.4 9.65l3-3.3'],
  provider: ['M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9z', 'M6 8h4'],
  external: ['M9.25 2.75h4v4M13.25 2.75 7.5 8.5', 'M11.5 9.5v3.75H2.75V4.5H6.5'],
  download: ['M8 2v8.25M4.75 7 8 10.25 11.25 7', 'M2.75 11.5v1.75h10.5V11.5'],
  user: ['M8 2.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z', 'M2.75 13.75a5.25 5.25 0 0 1 10.5 0'],
  lock: ['M3.5 7.25h9v6.25h-9z', 'M5.5 7.25V5a2.5 2.5 0 0 1 5 0v2.25'],
  eye: [
    'M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z',
    'M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
  ],
  question: ['M2 3h12v8H8l-3 2.5V11H2z', 'M8 5.25v3.5M6.25 7h3.5'],
  feed: ['M2 3h12v8H8l-3 2.5V11H2z', 'M5 5.75h6M5 8.25h4'],
  trash: ['M2.75 4.25h10.5M6 4.25V2.5h4v1.75', 'M4 4.25l.5 9.25h7l.5-9.25'],
  clock: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M8 4.5V8l2.25 1.5'],
  live: ['M8 2.5a5.5 5.5 0 1 0 5.5 5.5', 'M8 6.5v3M6.5 8h3'],
  died: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5'],
  need: ['M8 2 14.5 13.5h-13z', 'M8 6.5v3M8 11.5v.1'],
  star: ['M8 1.75 9.9 5.6l4.25.62-3.08 3 .73 4.23L8 11.45l-3.8 2 .73-4.23-3.08-3 4.25-.62z'],
  pass: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M5.25 8.25 7.25 10.25 10.75 6'],
  skip: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M5.25 8h5.5'],
  planned: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M8 7.75v.5'],
  file: ['M4 1.75h5.5L12.5 4.75v9.5H4z', 'M9.25 2v3h3'],
  folder: ['M1.75 3.25h4.5l1.5 1.5h6.5v8H1.75z'],
  pr: [
    'M4 2a1.75 1.75 0 1 0 0 3.5A1.75 1.75 0 0 0 4 2zM4 10.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
    'M12 10.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zM4 5.5v5M12 10.5V6.25c0-1.5-1-2.5-2.5-2.5H8',
    'M9.75 1.75 7.75 3.75l2 2',
  ],
  'pc-lost': ['M1.75 2.25h12.5V11H1.75z', 'M8 11v2.75M5.25 13.75h5.5', 'M6.4 5l3.2 3.2M9.6 5 6.4 8.2'],
  'pc-back': ['M1.75 2.25h12.5V11H1.75z', 'M8 11v2.75M5.25 13.75h5.5', 'M5.8 6.7l1.6 1.6 2.9-3.2'],
  'phone-lost': ['M4 1.5h8v13H4z', 'M6.6 5.4l2.8 2.8M9.4 5.4 6.6 8.2', 'M7.25 12.25h1.5'],
  phone: ['M4.75 1.75h6.5v12.5h-6.5z', 'M7.25 12h1.5'],
  remote: ['M8.5 10.75H1.75v-8h12.5V5.5M4.5 13.25h4M6.5 10.75v2.5M10.75 7.75h3.5v6.5h-3.5z'],
  desktop: ['M1.75 2.75h12.5v8H1.75z', 'M6 13.75h4M8 10.75v3'],
  browser: ['M1.75 2.75h12.5v10.5H1.75z', 'M1.75 5.75h12.5', 'M3.75 4.25h.01M5.5 4.25h.01'],
  terminal: ['M1.75 2.75h12.5v10.5H1.75z', 'M4.25 6.25 6.5 8.25l-2.25 2', 'M8 10.25h3.5'],
  server: ['M2.25 2.25h11.5v4.5H2.25zM2.25 9.25h11.5v4.5H2.25z', 'M4.5 4.5h.01M4.5 11.5h.01'],
  chip: [
    'M4.25 4.25h7.5v7.5h-7.5z',
    'M6.25 1.75v2.5M9.75 1.75v2.5M6.25 11.75v2.5M9.75 11.75v2.5',
    'M1.75 6.25h2.5M1.75 9.75h2.5M11.75 6.25h2.5M11.75 9.75h2.5',
  ],
  branch: [
    'M4.5 2a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM4.5 11a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM4.5 5v6',
    'M11.5 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11.5 5.5c0 3-7 2.25-7 5.5',
  ],
  moon: ['M13.25 9.6A5.75 5.75 0 1 1 6.4 2.75a4.5 4.5 0 0 0 6.85 6.85z'],
  sun: [
    'M8 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z',
    'M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25',
    'M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9',
  ],
  changes: ['M4 1.75h5.5L12.5 4.75v9.5H4z', 'M8.25 5.25v3.5M6.5 7h3.5M6.5 11h3.5'],
  layers: ['M8 2 14 5.25 8 8.5 2 5.25z', 'M2.5 8.25 8 11.25l5.5-3M2.5 11 8 14l5.5-3'],
  camera: ['M1.75 4.75h3l1.25-2h4l1.25 2h3v8.5H1.75z', 'M8 6.5a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z'],
  report: ['M3 1.75h7L13 4.75v9.5H3z', 'M5.5 11.5V9M8 11.5V6.75M10.5 11.5V8'],
  fit: ['M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5'],
  more: ['M8 3.5v9M3.5 8h9'],
  less: ['M3.5 8h9'],
  dots: [
    'M2.75 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M7.5 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M12.25 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0',
  ],
  play: ['M4.75 2.75 12.5 8l-7.75 5.25z'],
  pause: ['M5.25 3.25v9.5M10.75 3.25v9.5'],
  back: ['M10 3.5 5.5 8l4.5 4.5'],
  next: ['M6 3.5 10.5 8 6 12.5'],
  close: ['M4 4l8 8M12 4l-8 8'],
  package: ['M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9z', 'M2.5 4.9 8 8l5.5-3.1M8 8v6.25'],
  steer: [
    'M2 5h6.5M11.5 5H14M2 11h2.5M7.5 11H14',
    'M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  ],
  compass: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M10.75 5.25 9 9l-3.75 1.75L7 7z'],
  leave: ['M6.5 2.75H2.75v10.5H6.5', 'M6 8h7.75M10.75 5l3 3-3 3'],
  enter: ['M9.5 2.75h3.75v10.5H9.5', 'M2.25 8H10M7 5l3 3-3 3'],
  gauge: ['M2 11.5a6 6 0 1 1 12 0', 'M8 11.5l2.75-4'],
  control: ['M1.75 4.25h12.5v7.5H1.75z', 'M5 8h6'],
  clip: ['M13 7.5 7.75 12.75a3 3 0 0 1-4.25-4.25l5.5-5.5a2 2 0 0 1 2.85 2.85L6.4 11.3a1 1 0 0 1-1.45-1.4L9.75 5.1'],
  search: ['M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z', 'M10.25 10.25 13.5 13.5'],
  pencil: ['M2.75 13.25 3.5 10l7-7 2.5 2.5-7 7z', 'M9.25 4.25l2.5 2.5'],
  globe: [
    'M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z',
    'M1.75 8h12.5',
    'M8 1.75c2.25 2 2.25 10.5 0 12.5M8 1.75c-2.25 2-2.25 10.5 0 12.5',
  ],
  restart: ['M13.5 8a5.5 5.5 0 1 1-1.6-3.9', 'M13.5 2v3h-3'],
  spark: ['M8 1.75 9.4 6.6 14.25 8 9.4 9.4 8 14.25 6.6 9.4 1.75 8 6.6 6.6z'],
  slash: ['M10.5 2.5 5.5 13.5'],
  at: [
    'M10.5 8a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0zm0-2.5V9c0 1 .75 1.5 1.5 1.5s1.75-.75 1.75-2.5a5.75 5.75 0 1 0-2.5 4.75',
  ],
  image: ['M1.75 2.75h12.5v10.5H1.75z', 'M1.75 10.5 5.5 7l3.25 3 2-1.75 3.5 3', 'M10.75 5.5h.01'],
  copy: ['M5.5 5.5h7.75v7.75H5.5z', 'M10.5 5.5V2.75H2.75v7.75H5.5'],
  check: ['M3 8.5 6.5 12 13 4.5'],
  down: ['M3.5 6 8 10.5 12.5 6'],
  think: [
    'M8 2.25a3.75 3.75 0 0 0-3.75 3.75c0 1.5.75 2.5 1.75 3.25V11h4V9.25c1-.75 1.75-1.75 1.75-3.25A3.75 3.75 0 0 0 8 2.25z',
    'M6.25 13.25h3.5',
  ],
  bolt: ['M9 1.75 3.5 9H8l-1 5.25L12.5 7H8z'],
  fold: ['M4.5 2.5 8 6l3.5-3.5M4.5 13.5 8 10l3.5 3.5'],
  unfold: ['M4.5 5.5 8 2l3.5 3.5M4.5 10.5 8 14l3.5-3.5'],
  stop: ['M4.25 4.25h7.5v7.5h-7.5z'],
  send: ['M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25'],
  dock: ['M1.75 2.75h12.5v10.5H1.75z', 'M10 2.75v10.5'],
  helpers: [
    'M8 1.75a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3.5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    'M8 5.75V8M8 8l-3.4 2.4M8 8l3.4 2.4',
  ],
  todo: ['M2.5 4.25l1.25 1.25L6 3.25M2.5 10.25l1.25 1.25L6 9.25M8.5 4.5h5M8.5 10.5h5'],
  plus: ['M8 3v10M3 8h10'],
  plug: ['M5.5 1.75v3M10.5 1.75v3M3.5 4.75h9v2.5a4.5 4.5 0 0 1-9 0zM8 11.75v2.5'],
  paste: ['M5.5 2.75h5v2h-5zM4 3.75H2.75v9.5h10.5v-9.5H12'],
  wrap: ['M2.5 4h11M2.5 8h8.5a2 2 0 0 1 0 4H8.5M10 10.5 8.5 12l1.5 1.5M2.5 12h3'],
};

export const LOGOS = new Set(['claude', 'antigravity']);

const shape = (paths) =>
  s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, ...paths.map((d) => s('path', { d })));

export const icon = (name) => {
  if (!name.startsWith('provider-')) {
    return shape(ICONS[name]);
  }
  const id = name.slice('provider-'.length);
  return LOGOS.has(id)
    ? h('img', { src: `/v2/shell/logos/${id}.png`, alt: '', 'aria-hidden': 'true' })
    : shape(ICONS.provider);
};
