import { inflateSync } from 'node:zlib';

export const HIDE =
  '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;text-decoration-color:transparent!important;transition:none!important}';
export const NEED = { body: 4.5, large: 3 };
export const LIMITS = { groups: 12, boxes: 24, samples: 3, texts: 600 };
const STILL_MS = 3000;
const GAP_MS = 400;
const BUSY = 0.1;
const SIGNATURE = '89504e470d0a1a0a';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function pngPixels(bytes) {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 33 || buffer.subarray(0, 8).toString('hex') !== SIGNATURE) {
    return null;
  }
  let header = null;
  const parts = [];
  for (let at = 8; at + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    const data = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        depth: data[8],
        colour: data[9],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      parts.push(data);
    } else if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }
  const channels = { 2: 3, 6: 4 }[header?.colour];
  if (!header || header.depth !== 8 || !channels || header.interlace !== 0 || parts.length === 0) {
    return null;
  }
  const { width, height } = header;
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) {
    return null;
  }
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? data[out + x - channels] : 0;
      const up = y > 0 ? data[out - stride + x] : 0;
      const corner = y > 0 && x >= channels ? data[out - stride + x - channels] : 0;
      const value = raw[row + x];
      const add = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter] ?? 0;
      data[out + x] = (value + add) & 0xff;
    }
  }
  return { width, height, channels, data };
}

const linear = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const luminanceOf = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

export function ratioOf(a, b) {
  const [hi, lo] = [luminanceOf(a), luminanceOf(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const hexOf = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

const round = (n) => Math.round(n * 100) / 100;

export const needOf = ({ size, bold }) => (size >= 24 || (bold && size >= 18.66) ? NEED.large : NEED.body);

const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));

function behind(image, box, scale) {
  const x0 = Math.max(0, Math.floor(box.x * scale));
  const y0 = Math.max(0, Math.floor(box.y * scale));
  const x1 = Math.min(image.width, Math.ceil((box.x + box.w) * scale));
  const y1 = Math.min(image.height, Math.ceil((box.y + box.h) * scale));
  const step = Math.max(1, Math.round(scale * 2));
  const found = [];
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const at = (y * image.width + x) * image.channels;
      found.push([image.data[at], image.data[at + 1], image.data[at + 2]]);
    }
  }
  return found;
}

export function drawnOf({ image, texts, size }) {
  const scale = image.width / size.width;
  const groups = new Map();
  let checked = 0;
  let busy = 0;
  for (const text of texts) {
    const pixels = behind(image, text, scale);
    if (pixels.length === 0) {
      continue;
    }
    checked += 1;
    const sorted = pixels.map((c) => [luminanceOf(c), c]).toSorted((p, q) => p[0] - q[0]);
    const median = sorted[Math.floor(sorted.length / 2)][1];
    if (sorted[Math.floor(sorted.length * 0.9)][0] - sorted[Math.floor(sorted.length * 0.1)][0] > BUSY) {
      busy += 1;
    }
    const fg = over(text.fg, median);
    const ratio = ratioOf(fg, median);
    const need = needOf(text);
    if (ratio >= need) {
      continue;
    }
    const worst = pixels.map((bg) => ratioOf(over(text.fg, bg), bg)).toSorted((p, q) => p - q)[
      Math.floor(pixels.length * 0.1)
    ];
    const key = `${hexOf(fg)}|${hexOf(median)}|${need}`;
    const group = groups.get(key) ?? {
      fg: hexOf(fg),
      bg: hexOf(median),
      ratio: round(ratio),
      worst: round(worst),
      need,
      count: 0,
      samples: [],
      boxes: [],
    };
    group.count += 1;
    group.worst = Math.min(group.worst, round(worst));
    if (group.samples.length < LIMITS.samples && !group.samples.includes(text.text)) {
      group.samples.push(text.text);
    }
    if (group.boxes.length < LIMITS.boxes) {
      group.boxes.push({
        x: text.x / size.width,
        y: text.y / size.height,
        w: text.w / size.width,
        h: text.h / size.height,
      });
    }
    groups.set(key, group);
  }
  const low = [...groups.values()].toSorted((p, q) => p.ratio - q.ratio || q.count - p.count);
  return { checked, busy, low: low.slice(0, LIMITS.groups) };
}

const keyOf = (text) => `${text.text}|${Math.round(text.x)}|${Math.round(text.y)}`;

export function steadyOf(first, again) {
  const before = new Map(first.map((text) => [keyOf(text), text.fg.join()]));
  return again.filter((text) => before.get(keyOf(text)) === text.fg.join());
}

export async function measure(page, size) {
  try {
    await page.evaluate((ms) => window.delamainExplore.still(ms), STILL_MS);
    const first = await page.evaluate((limit) => window.delamainExplore.texts(limit), LIMITS.texts);
    await wait(GAP_MS);
    const again = await page.evaluate((limit) => window.delamainExplore.texts(limit), LIMITS.texts);
    const texts = steadyOf(first.texts, again.texts);
    await page.evaluate((css) => window.delamainExplore.hide(css), HIDE);
    let bytes;
    try {
      bytes = await page.screenshot({ type: 'png' });
    } finally {
      await page.evaluate(() => window.delamainExplore.hide(null));
    }
    const image = pngPixels(bytes);
    if (!image) {
      return null;
    }
    return {
      ...drawnOf({ image, texts, size }),
      moving: again.texts.length - texts.length,
      canvases: again.canvases,
      overflow: again.overflow,
    };
  } catch {
    return null;
  }
}
