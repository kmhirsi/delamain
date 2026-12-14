// The colour maths of the Web UI (SPEC 5.12, 5.15): read a CSS colour, write it as hex, and measure the contrast of one
// colour on another. Pure, with no `node:` module: the server compares mockups with it, and the page imports it as
// `/plan/webui-colour.mjs` for the UI view and the UI lens.

/** The least contrast of a colour on its surface: as text, or as a shape (the mark, a border, an icon). */
export const NEED = { text: 4.5, mark: 3 };

const HEX = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;
const FUNCTION = /^rgba?\(([^)]+)\)$/iu;

/** The digits of a hex colour, two per channel, alpha included when it has one; null for anything else. */
function hexDigits(value) {
  const hex = HEX.exec(value)?.[1];
  if (!hex) {
    return null;
  }
  return hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
}

/** The parts of `rgb(…)` or `rgba(…)`, split on commas, spaces and the slash; null for anything else. */
const functionParts = (value) =>
  FUNCTION.exec(value)?.[1]
    .split(/[\s,/]+/u)
    .filter(Boolean) ?? null;

/** The red, green and blue of `#rgb`, `#rrggbb` (with or without alpha) or `rgb(r, g, b)`, each 0 to 255; null for anything else. */
export function parseColor(text) {
  const value = String(text ?? '').trim();
  const full = hexDigits(value);
  if (full) {
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  }
  const parts = functionParts(value);
  if (!parts || parts.length < 3) {
    return null;
  }
  const channels = parts.slice(0, 3).map(Number);
  return channels.every((c) => Number.isFinite(c)) ? channels.map((c) => Math.round(c)) : null;
}

/** The opacity of a colour that `parseColor` reads, 0 to 1: 1 when it gives none, null when it cannot be read. */
export function alphaOf(text) {
  const value = String(text ?? '').trim();
  const full = hexDigits(value);
  if (full) {
    return full.length === 8 ? Number.parseInt(full.slice(6), 16) / 255 : 1;
  }
  const parts = functionParts(value);
  if (!parts || parts.length < 3 || parseColor(value) === null) {
    return null;
  }
  if (parts.length < 4) {
    return 1;
  }
  const said = parts[3];
  const amount = said.endsWith('%') ? Number(said.slice(0, -1)) / 100 : Number(said);
  return Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : null;
}

/** The colour `top` makes when it is painted over the opaque colour `under`: its channels, blended by its opacity. */
function over(top, under) {
  const [channels, alpha, base] = [parseColor(top), alphaOf(top), parseColor(under)];
  if (!channels || alpha === null || !base) {
    return null;
  }
  return channels.map((c, i) => Math.round(c * alpha + base[i] * (1 - alpha)));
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

/**
 * The contrast of colour `a` on colour `b`, 1 to 21; null when one of them cannot be read. A translucent `a` is first
 * blended over `b`, as the page paints it, so `rgb(0 0 0 / 10%)` on white is a faint grey and not black. `b` is read
 * as opaque: it is the canvas.
 */
export function contrast(a, b) {
  const [one, two] = [over(a, b), parseColor(b)];
  if (!one || !two) {
    return null;
  }
  const [light, dark] = [luminance(one), luminance(two)].toSorted((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
