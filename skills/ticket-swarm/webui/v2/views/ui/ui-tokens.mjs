// The colour tokens that the UI view shows, with what each one means and how much contrast it needs. The values are
// not here: the view reads them from the stylesheet, so this list and the app cannot disagree. Pure: no DOM.
// SPEC section 2 and 5.15.

/** The least contrast of a colour on its surface: as text, or as a shape (the mark, a border, an icon). */
export const NEED = { text: 4.5, mark: 3 };

/** The groups of the tokens, in the order the view shows them: `[token, meaning, need]`. */
export const GROUPS = [
  {
    id: 'states',
    name: 'States',
    tokens: [
      ['grey', 'Blocked or held (dashed border)', 'text'],
      ['text', 'Ready: waits for a slot', 'text'],
      ['blue', 'In progress, live, the selected item', 'text'],
      ['purple', 'In review, PR', 'text'],
      ['green', 'Done, PASS', 'text'],
      ['amber', 'Needs you', 'text'],
      ['red', 'FAIL, stopped, died', 'text'],
    ],
  },
  {
    id: 'models',
    name: 'Models',
    tokens: [
      ['haiku', 'Haiku: its label, orb, cell and series', 'text'],
      ['sonnet', 'Sonnet: its label, orb, cell and series', 'text'],
      ['opus', 'Opus: its label, orb, cell and series', 'text'],
    ],
  },
  {
    id: 'brand',
    name: 'Brand',
    tokens: [
      ['brand-haiku', 'The Haiku cell of the mark', 'mark'],
      ['brand-sonnet', 'The Sonnet cell of the mark', 'mark'],
      ['brand-opus', 'The Opus cell of the mark', 'mark'],
    ],
  },
];

/** The surfaces and the greys of text and lines: `[token, what it is for]`. */
export const SURFACES = [
  ['chrome', 'Title bar, activity bar, status bar'],
  ['canvas', 'A view, with a dot grid'],
  ['panel', 'A card, a node, the inspector'],
  ['raised', 'A control, a key cap'],
  ['line', 'A border'],
  ['line-soft', 'A border inside a card'],
  ['muted', 'Secondary text'],
  ['faint', 'A hint, a section label'],
];

/** The two colour schemes, in the order a value is written: light, then dark. */
export const SCHEMES = ['light', 'dark'];

/** The red, green and blue of `#rgb`, `#rrggbb` or `rgb(r, g, b)`, each 0 to 255; null for anything else. */
export function parseColor(text) {
  const value = String(text ?? '').trim();
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/iu.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  }
  const parts = /^rgba?\(([^)]+)\)$/iu
    .exec(value)?.[1]
    .split(/[\s,/]+/u)
    .filter(Boolean);
  if (!parts || parts.length < 3) {
    return null;
  }
  const channels = parts.slice(0, 3).map(Number);
  return channels.every((c) => Number.isFinite(c)) ? channels.map((c) => Math.round(c)) : null;
}

/** `#rrggbb` of a colour that `parseColor` reads; the text itself for one it does not. */
export function hexOf(text) {
  const channels = parseColor(text);
  return channels ? `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}` : String(text ?? '');
}

/** The relative luminance of a colour, as WCAG 2 defines it. */
function luminance(channels) {
  const [r, g, b] = channels.map((c) => {
    const part = c / 255;
    return part <= 0.039_28 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, 1 to 21; null when one of them cannot be read. */
export function contrast(a, b) {
  const [one, two] = [parseColor(a), parseColor(b)];
  if (!one || !two) {
    return null;
  }
  const [light, dark] = [luminance(one), luminance(two)].toSorted((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Each token of `GROUPS` measured on the canvas of each scheme. `values` is `{ light: { token: colour }, dark: … }`.
 * A row is `{ token, meaning, need, group, light: { hex, ratio, ok }, dark: … }`.
 */
export function measure(values) {
  return GROUPS.flatMap((group) =>
    group.tokens.map(([token, meaning, need]) => {
      const row = { token, meaning, need, group: group.id };
      for (const scheme of SCHEMES) {
        const ratio = contrast(values[scheme]?.[token], values[scheme]?.canvas);
        row[scheme] = { hex: hexOf(values[scheme]?.[token]), ratio, ok: ratio !== null && ratio >= NEED[need] };
      }
      return row;
    }),
  );
}

/** What the head of the view says of the rows of `measure`: the words and the tone. */
export function auditOf(rows) {
  const checks = rows.flatMap((row) => SCHEMES.map((scheme) => row[scheme]));
  const failed = checks.filter((check) => !check.ok).length;
  if (checks.length === 0) {
    return { text: 'No colour was read', tone: 'amber' };
  }
  return failed === 0
    ? { text: `${rows.length} colours pass in light and dark`, tone: 'green' }
    : { text: `${failed} of ${checks.length} colour checks fail`, tone: 'red' };
}

/** Every token the view shows, in order. */
export const allTokens = () => [
  ...GROUPS.flatMap((group) => group.tokens.map(([token]) => token)),
  ...SURFACES.map(([t]) => t),
];

/** The tokens as the CSS of a `:root` rule, each value as `light-dark(<light>, <dark>)`. */
export function cssOf(values) {
  const lines = allTokens().map(
    (token) => `  --${token}: light-dark(${hexOf(values.light?.[token])}, ${hexOf(values.dark?.[token])});`,
  );
  return [':root {', '  color-scheme: light dark;', ...lines, '}', ''].join('\n');
}

/** The tokens as JSON: `{ token: { light, dark } }`. */
export function jsonOf(values) {
  const tokens = Object.fromEntries(
    allTokens().map((token) => [token, { light: hexOf(values.light?.[token]), dark: hexOf(values.dark?.[token]) }]),
  );
  return `${JSON.stringify(tokens, null, 2)}\n`;
}
