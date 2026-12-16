export const BAND = { light: [0.43, 0.78], dark: [0.48, 0.7] };
export const CHROMA_FLOOR = 0.1;
export const CVD_TARGET = 8;
export const CVD_FLOOR = 6;
export const NORMAL_FLOOR = 15;

const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp = (c) => Math.max(0, Math.min(1, c));

function linearOf(hex) {
  const h = hex.replace(/^#/u, '');
  return [0, 2, 4].map((i) => toLinear(parseInt(h.slice(i, i + 2), 16) / 255));
}

function oklabOf([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function simulate(rgb, kind) {
  return MACHADO[kind].map((row) => clamp(row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]));
}

export function lightChroma(hex) {
  const [L, a, b] = oklabOf(linearOf(hex));
  return { L, C: Math.hypot(a, b) };
}

export function deltaE(x, y, kind) {
  const [p, q] = [x, y].map((hex) => oklabOf(kind ? simulate(linearOf(hex), kind) : linearOf(hex)));
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const pairsOf = (list) => list.flatMap((x, i) => list.slice(i + 1).map((y) => [x, y]));

export function checkPalette(palette, scheme) {
  const [lo, hi] = BAND[scheme];
  const pairs = pairsOf(palette);
  const worst = (kind) => Math.min(...pairs.map(([x, y]) => deltaE(x, y, kind)));
  return {
    band: palette.every((hex) => {
      const { L } = lightChroma(hex);
      return L >= lo && L <= hi;
    }),
    chroma: palette.every((hex) => lightChroma(hex).C >= CHROMA_FLOOR),
    cvd: Math.min(worst('protan'), worst('deutan')),
    normal: worst(),
  };
}
