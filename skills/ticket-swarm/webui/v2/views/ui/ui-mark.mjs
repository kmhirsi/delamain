// The brand mark as elements, for the UI view: the three cells of `shell/logos/delamain.svg`, coloured by the brand
// tokens of the stylesheet, and the lockups made of it. SPEC section 2, "Brand mark".
import { h, s } from '../../shell/dom.mjs';

/** The file of the mark, as the Web UI serves it. */
export const MARK_FILE = '/v2/shell/logos/delamain.svg';

/** The box of the mark, and the middle and the radius of each cell in it. */
export const BOX = { x: 8, y: 8, size: 48 };
export const CELLS = [
  { id: 'h', name: 'Tier 1', cx: 21.69, cy: 41.61, r: 7.6 },
  { id: 's', name: 'Tier 2', cx: 21.58, cy: 24.12, r: 9.6 },
  { id: 'o', name: 'Tier 3', cx: 40.03, cy: 34.77, r: 12 },
];

const PATHS = {
  h: 'M28.54 40.31 Q29.29 41.61 28.54 42.91 L26.24 46.89 Q25.49 48.19 23.99 48.19 L19.39 48.19 Q17.89 48.19 17.14 46.89 L14.84 42.91 Q14.09 41.61 14.84 40.31 L17.14 36.33 Q17.89 35.03 19.39 35.03 L23.99 35.03 Q25.49 35.03 26.24 36.33 Z M19.59 41.61 A2.1 2.1 0 1 0 23.79 41.61 A2.1 2.1 0 1 0 19.59 41.61 Z',
  s: 'M30.28 22.56 Q31.18 24.12 30.28 25.68 L27.28 30.87 Q26.38 32.43 24.58 32.43 L18.58 32.43 Q16.78 32.43 15.88 30.87 L12.88 25.68 Q11.98 24.12 12.88 22.56 L15.88 17.37 Q16.78 15.81 18.58 15.81 L24.58 15.81 Q26.38 15.81 27.28 17.37 Z M25.03 23.51 Q25.38 24.12 25.03 24.73 L23.83 26.80 Q23.48 27.41 22.78 27.41 L20.38 27.41 Q19.68 27.41 19.33 26.80 L18.13 24.73 Q17.78 24.12 18.13 23.51 L19.33 21.44 Q19.68 20.83 20.38 20.83 L22.78 20.83 Q23.48 20.83 23.83 21.44 Z',
  o: 'M50.93 32.86 Q52.03 34.77 50.93 36.68 L47.13 43.26 Q46.03 45.16 43.83 45.16 L36.23 45.16 Q34.03 45.16 32.93 43.26 L29.13 36.68 Q28.03 34.77 29.13 32.86 L32.93 26.28 Q34.03 24.38 36.23 24.38 L43.83 24.38 Q46.03 24.38 47.13 26.28 Z M44.93 33.90 Q45.43 34.77 44.93 35.64 L43.23 38.58 Q42.73 39.45 41.73 39.45 L38.33 39.45 Q37.33 39.45 36.83 38.58 L35.13 35.64 Q34.63 34.77 35.13 33.90 L36.83 30.96 Q37.33 30.09 38.33 30.09 L41.73 30.09 Q42.73 30.09 43.23 30.96 Z',
};

/** The cells of the mark: one group per tier, with the class the stylesheet colours and pulses. */
function cells() {
  return CELLS.map(({ id, cx, cy }) =>
    s(
      'g',
      { class: `brand-cell-${id}` },
      s('path', { 'fill-rule': 'evenodd', d: PATHS[id] }),
      id === 'o' ? s('circle', { cx, cy, r: 2.3 }) : null,
    ),
  );
}

/**
 * The mark, `px` wide and high. It is a picture with the name `label`; with none it is hidden from a screen reader.
 * `extra` are nodes drawn over the cells, in the units of the box.
 * @param {{ px?: number, label?: string, class?: string, extra?: Node[], stretch?: boolean }} [options]
 */
export function mark({ px, label, class: more = '', extra = [], stretch = false } = {}) {
  const { x, y, size } = BOX;
  return s(
    'svg',
    {
      class: `brand-mark ui-mark ${more}`.trim(),
      viewBox: `${x} ${y} ${size} ${size}`,
      style: px ? `width: ${px}px; height: ${px}px` : null,
      preserveAspectRatio: stretch ? 'none' : null,
      role: label ? 'img' : null,
      'aria-label': label ?? null,
      'aria-hidden': label ? null : 'true',
    },
    ...cells(),
    ...extra,
  );
}

/** The mark with its construction: the box, the circle each cell fits in, and the triangle of their middles. */
export function construction() {
  const { x, y, size } = BOX;
  const corners = CELLS.map(({ cx, cy }) => `${cx} ${cy}`).join(' L');
  return mark({
    label: 'The mark with its construction: three cells in a box of 48 by 48',
    class: 'ui-construction',
    extra: [
      s(
        'g',
        { class: 'ui-guide' },
        s('rect', { x, y, width: size, height: size }),
        ...CELLS.map(({ cx, cy, r }) => s('circle', { cx, cy, r })),
        s('path', { d: `M${corners} Z` }),
      ),
      ...CELLS.map(({ cx, cy }) => s('circle', { class: 'ui-guide-dot', cx, cy, r: 0.6 })),
    ],
  });
}

/** A lockup: the mark with the wordmark, side by side or stacked; `live` runs the pulse of a live run. */
export function lockup({ stacked = false, live = false, wordmark = true } = {}) {
  return h(
    'span',
    {
      class: `brand ui-lockup${stacked ? ' stacked' : ''}`,
      'data-live': live ? 'true' : null,
      role: 'img',
      'aria-label': wordmark ? 'Delamain' : 'The mark of Delamain',
    },
    mark(),
    wordmark ? h('span', { class: 'brand-name' }, 'Delamain') : null,
  );
}

/** The horizontal lockup as the text of an SVG file, in the colours `colours` (`{ h, s, o, text }`). */
export function lockupSvg(colours) {
  const fills = { h: colours.h, s: colours.s, o: colours.o };
  const paths = CELLS.map(({ id }) => `    <path fill="${fills[id]}" fill-rule="evenodd" d="${PATHS[id]}" />`);
  const dot = CELLS.find(({ id }) => id === 'o');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 264 60" width="264" height="60" fill="none" role="img" aria-label="Delamain">',
    '  <g transform="translate(2 2) scale(1.1667) translate(-8 -8)">',
    ...paths,
    `    <circle fill="${fills.o}" cx="${dot.cx}" cy="${dot.cy}" r="2.3" />`,
    '  </g>',
    `  <text x="66" y="31" fill="${colours.text}" font-family="'Segoe UI Variable Text', 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, sans-serif" font-size="24" font-weight="700" letter-spacing="0.14em" dominant-baseline="central">DELAMAIN</text>`,
    '</svg>',
    '',
  ].join('\n');
}
