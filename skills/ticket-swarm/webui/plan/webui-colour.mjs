export const NEED = { text: 4.5, mark: 3 };

const HEX = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;
const FUNCTION = /^rgba?\(([^)]+)\)$/iu;

function hexDigits(value) {
  const hex = HEX.exec(value)?.[1];
  if (!hex) {
    return null;
  }
  return hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
}

const functionParts = (value) =>
  FUNCTION.exec(value)?.[1]
    .split(/[\s,/]+/u)
    .filter(Boolean) ?? null;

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

function over(top, under) {
  const [channels, alpha, base] = [parseColor(top), alphaOf(top), parseColor(under)];
  if (!channels || alpha === null || !base) {
    return null;
  }
  return channels.map((c, i) => Math.round(c * alpha + base[i] * (1 - alpha)));
}

export function hexOf(text) {
  const channels = parseColor(text);
  return channels ? `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}` : String(text ?? '');
}

function luminance(channels) {
  const [r, g, b] = channels.map((c) => {
    const part = c / 255;
    return part <= 0.039_28 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [one, two] = [over(a, b), parseColor(b)];
  if (!one || !two) {
    return null;
  }
  const [light, dark] = [luminance(one), luminance(two)].toSorted((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
