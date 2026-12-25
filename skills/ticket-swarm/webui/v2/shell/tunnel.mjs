import { s } from './dom.mjs';

const MARK = '/v2/shell/logos/delamain.svg';
const LOGO = (form) => `/v2/shell/logos/tailscale-${form}.svg`;

const SIZES = [
  { name: 'wide', box: '0 0 1024 344', tube: 536, time: 4.9, top: 66, device: 32, phone: 868, rings: 9, start: 22 },
  { name: 'narrow', box: '0 0 781 330', tube: 293, time: 3.3, top: 60, device: 26, phone: 625, rings: 5, start: 20 },
];

const STREAKS = {
  wide: [
    [40, -0.94],
    [330, -2.57],
    [620, -4.21],
    [-40, -0.49],
    [250, -2.12],
    [540, -3.76],
  ],
  narrow: [
    [40, -0.95],
    [330, -2.6],
    [-70, -0.32],
    [220, -1.97],
  ],
};

const rect = (cls, x, y, width, height, rx = 0) => s('rect', { class: cls, x, y, width, height, rx: rx || null });
const path = (cls, d) => s('path', { class: cls, d });
const dot = (cls, cx, cy, r) => s('circle', { class: cls, cx, cy, r });
const brand = (x, y, size) => s('image', { class: 'tn-mark', href: MARK, x, y, width: size, height: size });

function card(x, y, width, ink, dim) {
  return [
    rect('tn-card', x, y, width, 32, 5),
    rect('tn-green', x, y + 4, 3, 24, 1.5),
    rect('tn-ink', x + 10, y + 9, ink, 4, 2),
    rect('tn-dim', x + 10, y + 19, dim, 4, 2),
  ];
}

const flow = (y, xs) => [
  path('tn-edge-live', `M${xs[0]} ${y}h54`),
  dot('tn-blue', xs[0], y, 4),
  dot('tn-blue', xs[1], y, 5.5),
  dot('tn-dim', xs[2], y, 4),
];

const pc = () => [
  path('tn-stand', 'M136 226h40l6 30h-52z'),
  rect('tn-stand', 104, 254, 104, 8, 4),
  rect('tn-case', 4, 40, 304, 188, 12),
  rect('tn-screen', 12, 48, 288, 172, 5),
  path('tn-bar', 'M17 48h278a5 5 0 0 1 5 5v13H12V53a5 5 0 0 1 5-5zM12 66h16v154H17a5 5 0 0 1-5-5z'),
  brand(16, 51, 12),
  rect('tn-ink', 33, 55, 40, 4, 2),
  rect('tn-dim', 112, 53, 90, 8, 2),
  ...[74, 88, 102, 116].map((y) => rect(y === 102 ? 'tn-blue' : 'tn-dim', 17, y, 6, 6, 1.5)),
  path('tn-edge', 'M112 104c18 0 10 36 28 36M112 176c18 0 10-36 28-36'),
  path('tn-edge-live', 'M232 140h22'),
  ...card(42, 88, 70, 42, 28),
  ...card(42, 160, 70, 36, 46),
  rect('tn-live', 140, 112, 92, 56, 6),
  rect('tn-blue', 140, 117, 3, 46, 1.5),
  rect('tn-ink', 151, 122, 58, 5, 2.5),
  ...flow(141, [155, 182, 209]),
  rect('tn-dim', 151, 154, 44, 4, 2),
  rect('tn-ink', 254, 133, 34, 14, 7),
];

const phone = () => [
  rect('tn-case', 12, 4, 112, 228, 18),
  rect('tn-screen', 18, 10, 100, 216, 13),
  rect('tn-bar', 54, 15, 28, 7, 3.5),
  brand(25, 28, 13),
  rect('tn-ink', 43, 32, 34, 4, 2),
  rect('tn-live', 25, 50, 86, 58, 6),
  rect('tn-blue', 25, 55, 3, 48, 1.5),
  rect('tn-ink', 36, 60, 56, 5, 2.5),
  ...flow(80, [40, 67, 94]),
  rect('tn-dim', 36, 94, 42, 4, 2),
  ...card(25, 116, 86, 46, 30),
  ...card(25, 156, 86, 38, 50),
  path('tn-edge', 'M18 199h100'),
  ...[31, 53, 75, 97].map((x) => rect(x === 53 ? 'tn-blue' : 'tn-dim', x, 208, 8, 8, 2)),
];

const GRADIENTS = {
  glass: [
    ['stop', 0, 0.34],
    ['stop', 0.3, 0.08],
    ['stop', 0.7, 0.08],
    ['stop', 1, 0.34],
  ],
  'glass-grey': [
    ['stop-grey', 0, 0.3],
    ['stop-grey', 0.3, 0.08],
    ['stop-grey', 0.7, 0.08],
    ['stop-grey', 1, 0.3],
  ],
  core: [
    ['stop', 0, 0],
    ['stop', 0.5, 0.34],
    ['stop', 1, 0],
  ],
  halo: [
    ['stop', 0, 0],
    ['stop', 0.5, 0.2],
    ['stop', 1, 0],
  ],
  tail: [
    ['stop', 0, 0],
    ['stop', 0.72, 0.9],
    ['stop-spark', 1, 1],
  ],
};

const gradients = (id) =>
  Object.entries(GRADIENTS).map(([name, stops]) =>
    s(
      'linearGradient',
      { id: `${id}-${name}`, x1: 0, y1: 0, x2: name === 'tail' ? 1 : 0, y2: name === 'tail' ? 0 : 1 },
      ...stops.map(([cls, offset, opacity]) => s('stop', { class: `tn-${cls}`, offset, 'stop-opacity': opacity })),
    ),
  );

const filled = (id, cls, name, y, width, height) =>
  s('rect', { class: cls, y, width, height, fill: `url(#${id}-${name})` });

const streak = (id) => [
  s('rect', { y: -9, width: 172, height: 18, rx: 9, fill: `url(#${id}-tail)`, opacity: 0.22 }),
  s('rect', { y: -2.5, width: 168, height: 5, rx: 2.5, fill: `url(#${id}-tail)` }),
];

function comets(id, { name, tube, time }) {
  const all = STREAKS[name];
  const half = all.length / 2;
  const lane = (transform, part) =>
    s(
      'g',
      { transform },
      ...part.map(([at, late]) =>
        s('g', { class: 'tn-comet', style: `--at: ${at}px; --late: ${late}s` }, ...streak(id)),
      ),
    );
  return s(
    'svg',
    {
      class: 'tn-comets',
      width: tube,
      height: 200,
      style: `width: ${tube}px; height: 200px; --run: ${tube + 154}px; --time: ${time}s`,
    },
    lane('translate(0 83)', all.slice(0, half)),
    lane(`translate(${tube} 117) scale(-1 1)`, all.slice(half)),
  );
}

function passage(id, size) {
  const { tube: long, rings, start } = size;
  const arcs = Array.from({ length: rings }, (_, i) => `M${start + i * 60} 54A14 46 0 0 1 ${start + i * 60} 146`);
  const beams = (cls, ys, height) => path(cls, ys.map((y) => `M0 ${y}h${long}v${height}H0z`).join(''));
  return s(
    'g',
    { transform: `translate(340 ${size.top})` },
    filled(id, 'tn-glass-grey', 'glass-grey', 54, long, 92),
    filled(id, 'tn-glass', 'glass', 54, long, 92),
    s(
      'g',
      { class: 'tn-lit' },
      s('g', { class: 'tn-glow' }, filled(id, null, 'halo', 4, long, 192), filled(id, null, 'core', 60, long, 80)),
    ),
    path('tn-ring', arcs.join('')),
    s('g', { class: 'tn-beams' }, beams('tn-beam-soft', [74, 108], 18), beams('tn-beam', [80.5, 114.5], 5)),
    comets(id, size),
    path('tn-rim', `M0 54h${long}M0 146h${long}`),
    s(
      'g',
      { transform: `translate(${long / 2} 100)` },
      dot('tn-badge', 0, 0, 35),
      ...['light', 'dark'].map((form) =>
        s('image', { class: `tn-logo tn-logo-${form}`, href: LOGO(form), x: -22, y: -22, width: 44, height: 44 }),
      ),
    ),
    rect('tn-collar', -8, 50, 14, 100, 4),
    rect('tn-collar', long - 7, 50, 16, 100, 4),
  );
}

const drawing = (id, size) =>
  s(
    'svg',
    { class: `tn-${size.name}`, viewBox: size.box, 'aria-hidden': 'true' },
    passage(id, size),
    s('g', { transform: `translate(28 ${size.device})` }, s('g', { class: 'tn-pc' }, ...pc())),
    s('g', { transform: `translate(${size.phone} ${size.device + 16})` }, s('g', { class: 'tn-phone' }, ...phone())),
  );

const markPage = () => document.documentElement?.toggleAttribute('data-page-hidden', document.hidden === true);

let watched = false;
let made = 0;

function watchPage() {
  if (watched) {
    return;
  }
  watched = true;
  document.addEventListener?.('visibilitychange', markPage);
  markPage();
}

export function tunnelScene() {
  watchPage();
  made += 1;
  const id = `tn${made}`;
  const el = s(
    'svg',
    { class: 'tunnel', role: 'img' },
    s('defs', {}, ...gradients(id)),
    ...SIZES.map((size) => drawing(id, size)),
  );
  const set = (state, words) => {
    el.setAttribute('data-state', state);
    el.setAttribute('aria-label', words);
  };
  set('off', 'Remote control is off');
  return { el, set };
}
