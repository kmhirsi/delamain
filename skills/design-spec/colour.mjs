const NAMED = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  navy: '#000080',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  gold: '#ffd700',
  indigo: '#4b0082',
  violet: '#ee82ee',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  darkblue: '#00008b',
  darkgreen: '#006400',
  darkred: '#8b0000',
  lightblue: '#add8e6',
  lightgreen: '#90ee90',
  whitesmoke: '#f5f5f5',
  gainsboro: '#dcdcdc',
  crimson: '#dc143c',
  tomato: '#ff6347',
  coral: '#ff7f50',
  salmon: '#fa8072',
  khaki: '#f0e68c',
  beige: '#f5f5dc',
  ivory: '#fffff0',
  slategray: '#708090',
  steelblue: '#4682b4',
  royalblue: '#4169e1',
  dodgerblue: '#1e90ff',
  skyblue: '#87ceeb',
  seagreen: '#2e8b57',
  forestgreen: '#228b22',
  firebrick: '#b22222',
  goldenrod: '#daa520',
  chocolate: '#d2691e',
  tan: '#d2b48c',
  orchid: '#da70d6',
  plum: '#dda0dd',
  turquoise: '#40e0d0',
};

export const namedColour = (word) => NAMED[String(word).toLowerCase()] ?? null;

const pad = (n) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');

const fromChannels = (r, g, b, a = 1) => `#${pad(r)}${pad(g)}${pad(b)}${a < 1 ? pad(a * 255) : ''}`;

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

const channel = (part) => (part.endsWith('%') ? (Number(part.slice(0, -1)) * 255) / 100 : Number(part));
const alpha = (part) => {
  if (part === undefined) {
    return 1;
  }
  return part.endsWith('%') ? Number(part.slice(0, -1)) / 100 : Number(part);
};

function fromOklch(l, c, h) {
  const rad = (h * Math.PI) / 180;
  return fromOklab(l, c * Math.cos(rad), c * Math.sin(rad));
}

function fromOklab(L, a, b) {
  const l = (L + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3;
  const m = (L - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3;
  const s = (L - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3;
  const lin = [
    4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s,
    -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s,
    -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s,
  ];
  return lin.map((x) => 255 * (x <= 0.003_130_8 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
}

export function hexFrom(raw, { argb = false } = {}) {
  const text = String(raw ?? '')
    .trim()
    .toLowerCase();
  let m = /^(?:#|0x)([\da-f]{3,8})$/u.exec(text);
  if (m) {
    let digits = m[1];
    if (digits.length === 3 || digits.length === 4) {
      digits = [...digits].map((c) => c + c).join('');
    }
    if (digits.length === 6) {
      return `#${digits}`;
    }
    if (digits.length === 8) {
      const [rgb, a] = argb ? [digits.slice(2), digits.slice(0, 2)] : [digits.slice(0, 6), digits.slice(6)];
      return a === 'ff' ? `#${rgb}` : `#${rgb}${a}`;
    }
    return null;
  }
  m = /^(rgba?|hsla?|oklch|oklab)\(([^)]*)\)$/u.exec(text);
  if (m) {
    const parts = m[2].split(/[\s,/]+/u).filter(Boolean);
    if (parts.length < 3) {
      return null;
    }
    const [x, y, z, a] = parts;
    let rgb;
    if (m[1].startsWith('rgb')) {
      rgb = [channel(x), channel(y), channel(z)];
    } else if (m[1].startsWith('hsl')) {
      rgb = hslToRgb(Number.parseFloat(x), Number.parseFloat(y) / 100, Number.parseFloat(z) / 100);
    } else if (m[1] === 'oklch') {
      const l = x.endsWith('%') ? Number.parseFloat(x) / 100 : Number(x);
      rgb = fromOklch(l, Number.parseFloat(y), Number.parseFloat(z));
    } else {
      const l = x.endsWith('%') ? Number.parseFloat(x) / 100 : Number(x);
      rgb = fromOklab(l, Number(y), Number(z));
    }
    if (!rgb.every(Number.isFinite)) {
      return null;
    }
    return fromChannels(...rgb, alpha(a));
  }
  return namedColour(text);
}

export function rgbOf(hex) {
  const digits = String(hex).slice(1);
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16));
}

const linear = (c) => {
  const v = c / 255;
  return v <= 0.040_45 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

export function oklabOf(hex) {
  const [r, g, b] = rgbOf(hex).map(linear);
  const l = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
  const m = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
  const s = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
  return [
    0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s,
    1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s,
    0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s,
  ];
}

export function distance(a, b) {
  const [x, y] = [oklabOf(a), oklabOf(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100;
}

const FAMILIES = [
  [20, 'red'],
  [50, 'orange'],
  [80, 'amber'],
  [105, 'yellow'],
  [135, 'lime'],
  [165, 'green'],
  [190, 'teal'],
  [215, 'cyan'],
  [255, 'blue'],
  [280, 'indigo'],
  [305, 'violet'],
  [330, 'purple'],
  [355, 'pink'],
  [361, 'red'],
];

export function nameOf(hex) {
  const [L, a, b] = oklabOf(hex);
  const chroma = Math.hypot(a, b);
  const step = Math.min(950, Math.max(50, Math.round(((1 - L) * 1000) / 50) * 50));
  if (chroma < 0.03) {
    return `grey-${step}`;
  }
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return `${FAMILIES.find(([edge]) => hue < edge)[1]}-${step}`;
}

function luminance(hex) {
  const [r, g, b] = rgbOf(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastOf(fg, bg) {
  const [x, y] = [luminance(fg), luminance(bg)].toSorted((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
