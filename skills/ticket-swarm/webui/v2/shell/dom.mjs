// Elements with data as text, never as HTML.

function fill(el, props, kids) {
  for (const [name, value] of Object.entries(props)) {
    if (value !== null && value !== undefined && value !== false) {
      el.setAttribute(name, value === true ? '' : value);
    }
  }
  el.append(...kids.filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return el;
}

/** An HTML element: `props` are attributes, `kids` are nodes or texts. */
export const h = (tag, props = {}, ...kids) => fill(document.createElement(tag), props, kids);

/** An SVG element. */
export const s = (tag, props = {}, ...kids) =>
  fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

/** Every icon of the app by name, each the paths of a 16 px grid. */
export const ICONS = {
  // The lenses of the Codebase view.
  structure: ['M2.75 2.5h4.5v3.75h-4.5z', 'M8.75 9.75h4.5v3.75h-4.5z', 'M5 6.25v3.4c0 1.1.9 2 2 2h1.75'],
  stories: [
    'M4 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    'M12 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    'M5.5 12h3.25a2 2 0 0 0 0-4h-1.5a2 2 0 0 1 0-4h3.25',
  ],
  quality: ['M1.75 8.5h2.75l1.75-5 3.25 9.5 1.75-4.5h3'],
  security: ['M8 1.75 13 3.6v4.15c0 3-2 5.25-5 6.5-3-1.25-5-3.5-5-6.5V3.6z', 'M5.75 8 7.4 9.65l3-3.3'],
  // A Provider with no logo.
  provider: ['M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9z', 'M6 8h4'],
  external: ['M9.25 2.75h4v4M13.25 2.75 7.5 8.5', 'M11.5 9.5v3.75H2.75V4.5H6.5'],
  download: ['M8 2v8.25M4.75 7 8 10.25 11.25 7', 'M2.75 11.5v1.75h10.5V11.5'],
  lock: ['M3.5 7.25h9v6.25h-9z', 'M5.5 7.25V5a2.5 2.5 0 0 1 5 0v2.25'],
  eye: [
    'M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z',
    'M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
  ],
  question: ['M2 3h12v8H8l-3 2.5V11H2z', 'M8 5.25v3.5M6.25 7h3.5'],
  // The feed of an orchestrator: its lines of talk.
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
  pr: [
    'M4 2a1.75 1.75 0 1 0 0 3.5A1.75 1.75 0 0 0 4 2zM4 10.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
    'M12 10.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zM4 5.5v5M12 10.5V6.25c0-1.5-1-2.5-2.5-2.5H8',
    'M9.75 1.75 7.75 3.75l2 2',
  ],
  // The kinds of device and chip of the passport, where no platform logo names them.
  phone: ['M4.75 1.75h6.5v12.5h-6.5z', 'M7.25 12h1.5'],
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
};

// The Providers with a logo in `shell/logos/`: the files their owners publish, never redrawn or recoloured.
/** The Providers that have a logo in `shell/logos`, a PNG each. */
export const LOGOS = new Set(['claude', 'antigravity']);

const shape = (paths) =>
  s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, ...paths.map((d) => s('path', { d })));

/** The icon `name` in the current colour; for `provider-<id>`, the logo of that Provider, else a neutral icon. */
export const icon = (name) => {
  if (!name.startsWith('provider-')) {
    return shape(ICONS[name]);
  }
  const id = name.slice('provider-'.length);
  return LOGOS.has(id)
    ? h('img', { src: `/v2/shell/logos/${id}.png`, alt: '', 'aria-hidden': 'true' })
    : shape(ICONS.provider);
};
