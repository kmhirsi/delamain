// Paints the display list of `codebase-draw.mjs` on the canvas of the Codebase view (SPEC 5.10), and finds the tip under
// the pointer. Text grows with the scale; lines, edges and dashes keep their width on the screen. A text with a `max`
// is measured and cut with an ellipsis to that width, so no glyph is cut at an edge.

/**
 * The look of each class; `fill` and `stroke` are colour tokens of the page, `width`, `dash` and `round` (the
 * radius of the corners of a line) screen pixels. A text with `px` is never smaller than that on the screen: far out
 * it grows in the world, up to `most`. One that is still under `hide` screen pixels is left out, or says its `short`.
 */
const STYLE = {
  'cb-part': { fill: 'panel', stroke: 'line', width: 1.5 },
  'cb-part.stray': { dash: [6, 4] },
  'cb-part.focus': { stroke: 'blue' },
  'cb-part-name': { fill: 'text', size: 22, weight: 600 },
  'cb-state': { fill: 'text', size: 12, align: 'right', px: 8.5, most: 22, hide: 7 },
  'cb-state.good': { fill: 'green' },
  'cb-state.warn': { fill: 'amber' },
  'cb-state.bad': { fill: 'red' },
  'cb-part-purpose': { fill: 'muted', size: 12, px: 8.5, most: 13, hide: 7 },
  'cb-part-surface': { fill: 'text', size: 12, weight: 600, px: 8.5, most: 13, hide: 7 },
  'cb-part-face': { fill: 'muted', size: 11, px: 8.5, most: 13, hide: 7 },
  'cb-no-face': { stroke: 'amber', width: 2, dash: [6, 4] },
  'cb-file': { fill: 'raised', stroke: 'cb-file-edge', width: 1 },
  'cb-file.face': { stroke: 'blue', width: 1.5 },
  'cb-file.around': { stroke: 'amber', width: 1.5 },
  'cb-file.tint-green': { fill: 'cb-tint-green' },
  'cb-file.tint-amber': { fill: 'cb-tint-amber' },
  'cb-file.tint-red': { fill: 'cb-tint-red' },
  'cb-file-name': { fill: 'text', size: 5, px: 9.5, most: 6.5 },
  'cb-file-text': { fill: 'muted', size: 3.5 },
  'cb-area': { stroke: 'faint', width: 1.25 },
  'cb-area-name': { fill: 'text', size: 8, weight: 600, px: 8.5, most: 16, hide: 6.5, plate: 'panel' },
  'cb-area-purpose': { fill: 'muted', size: 4.5 },
  'cb-tag': { fill: 'cb-tag-fill', stroke: 'blue', width: 1 },
  'cb-tag.unused': { fill: 'panel', stroke: 'amber', dash: [4, 3] },
  'cb-tag-name': { fill: 'text', size: 6, px: 9, most: 6.6 },
  'cb-package-box': { fill: 'panel', stroke: 'line', width: 1 },
  'cb-package-name': { fill: 'text', size: 7, mono: true },
  'cb-user': { fill: 'panel', stroke: 'blue', width: 1.5 },
  'cb-story': { fill: 'panel', stroke: 'blue', width: 1 },
  'cb-story.no-path': { stroke: 'amber', dash: [4, 3] },
  'cb-story.traced': { fill: 'raised', width: 2.5 },
  'cb-story-name': { fill: 'text', size: 11, px: 8.5, most: 15 },
  'cb-story-wire': { stroke: 'blue', width: 1, alpha: 0.7, round: 5 },
  'cb-group': { fill: 'muted', size: 11, weight: 600, px: 8.5, most: 13 },
  'cb-divider': { stroke: 'line', width: 1, dash: [8, 6] },
  'cb-caption': { fill: 'muted', size: 12, px: 9, most: 18 },
  'cb-caption.end': { align: 'right' },
  'cb-wire-line': { stroke: 'cb-wire', width: 1.25, round: 7 },
  'cb-wire-line.around': { stroke: 'cb-wire-amber', width: 1.5 },
  'cb-wire-line.no-interface': { stroke: 'cb-wire-soft', width: 1, dash: [4, 4] },
  'cb-wire-line.forbidden': { stroke: 'red', width: 2 },
  'cb-wire-line.outside': { stroke: 'cb-wire-out', width: 1, dash: [2, 3] },
  'cb-wire-line.lit': { width: 2.5, dash: [] },
  'cb-outside': { fill: 'canvas', stroke: 'cb-wire-out', width: 1.25 },
  'cb-outside.lit': { width: 3 },
  'cb-data': { fill: 'canvas', stroke: 'cb-data', width: 1.25 },
  'cb-data.lit': { width: 3 },
  'cb-data-ear': { stroke: 'cb-data', width: 1.25 },
  'cb-data-line': { stroke: 'cb-data', width: 2, round: 7 },
  'cb-file.data': { fill: 'canvas', stroke: 'cb-data', dash: [3, 2] },
  'cb-part.lit': { stroke: 'blue', width: 2.5 },
  'cb-wire-tail': { stroke: 'cb-wire', width: 1, alpha: 0.3 },
  'cb-wire-tail.around': { stroke: 'amber' },
  'cb-wire-tail.no-interface': { stroke: 'amber', dash: [4, 4] },
  'cb-wire-tail.forbidden': { stroke: 'red' },
  'cb-path': { stroke: 'blue', width: 2.5, round: 7 },
  'cb-path.unclear': { stroke: 'amber', dash: [7, 5] },
  'cb-mark': { fill: 'blue', stroke: 'canvas', width: 1.5 },
  'cb-mark.unclear': { fill: 'amber' },
  'cb-pin': { fill: 'amber', stroke: 'canvas', width: 1.5 },
  'cb-pin.error': { fill: 'red' },
  'cb-pin.info': { fill: 'blue' },
  'cb-pin-n': { fill: 'on-solid', size: 8, weight: 700, align: 'center' },
  'cb-wire-n': { fill: 'text', size: 7, weight: 600, px: 9.5, most: 22, plate: 'canvas' },
  'cb-more': { fill: 'muted', size: 6, align: 'center' },
  'cb-work': { fill: 'blue', stroke: 'canvas', width: 1 },
  'cb-work-n': { fill: 'on-solid', size: 7, weight: 700, align: 'center' },
};
/** How much of its colour an item that dims keeps. */
const FAINT = 0.2;
const LEVEL_OF_CLASS = { l2: 2, l3: 3 };
/** How near a line the pointer is on it, in screen pixels. */
const NEAR = 4;

/** The style and the level of a class list: the first class is the base, the others change it. */
function look(cls) {
  const [base, ...rest] = cls.split(' ');
  const level = Math.max(1, ...rest.map((one) => LEVEL_OF_CLASS[one] ?? 1));
  return { style: Object.assign({}, STYLE[base], ...rest.map((one) => STYLE[`${base}.${one}`])), level };
}

/** The colours and fonts of the theme that `canvas` is in: a token resolves only as the style of an element. */
function theme(canvas) {
  const computed = getComputedStyle(canvas);
  const sans = computed.fontFamily;
  const mono = computed.getPropertyValue('--mono').trim() || 'monospace';
  const colours = new Map();
  const colour = (token) => {
    if (!colours.has(token)) {
      canvas.style.color = `var(--${token})`;
      colours.set(token, getComputedStyle(canvas).color);
    }
    return colours.get(token);
  };
  return { colour, sans, mono };
}

/** Fills and strokes the path of `ctx` as `style` says. */
/** The shades of the wires of one colour, so that two side by side are told apart: a wire has that of its part. */
const SHADES = [
  'none',
  'brightness(1.3)',
  'brightness(0.78)',
  'hue-rotate(-16deg) brightness(1.15)',
  'hue-rotate(14deg) brightness(0.9)',
  'saturate(0.6) brightness(1.2)',
];

function ink({ ctx, colour, scale }, style) {
  if (style.fill) {
    ctx.fillStyle = colour(style.fill);
    ctx.fill();
  }
  if (style.stroke) {
    ctx.strokeStyle = colour(style.stroke);
    ctx.lineWidth = style.width / scale;
    ctx.setLineDash((style.dash ?? []).map((one) => one / scale));
    ctx.stroke();
  }
}

/** The radius of the dot and the length of the arrow at the end of a line, in screen pixels. */
const END = { dot: 2.75, arrow: 6 };
/** The room around the text of a label on its plate, in world units. */
const PLATE = { x: 3, y: 2 };
/** The widths of the texts that were measured, by font and text. */
const measured = new Map();

function widthOf(ctx, value) {
  const key = `${ctx.font}\n${value}`;
  if (!measured.has(key)) {
    if (measured.size > 20000) {
      measured.clear();
    }
    measured.set(key, ctx.measureText(value).width);
  }
  return measured.get(key);
}

/** `value` cut with an ellipsis to `max` in the font of `ctx`; empty when fewer than `least` of its characters fit. */
function cut(ctx, value, max, least = 3) {
  if (max === undefined || widthOf(ctx, value) <= max) {
    return value;
  }
  let [low, high] = [0, value.length - 1];
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (widthOf(ctx, `${value.slice(0, mid).trimEnd()}…`) <= max) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low >= Math.min(least, value.length) ? `${value.slice(0, low).trimEnd()}…` : '';
}

/** The size of a text in the world: its own, or more far out so it is `style.px` on the screen, up to `style.most`. */
function sizeOf({ scale }, item, style) {
  const size = item.size ?? style.size;
  return style.px ? Math.min(style.most ?? size, Math.max(size, style.px / scale)) : size;
}

/** Sets the font of `item` and returns the size and what of its text shows: none when its room is too low. */
function shown(pen, item, style) {
  const size = sizeOf(pen, item, style);
  pen.ctx.font = `${style.weight ?? 400} ${size}px ${style.mono ? pen.mono : pen.sans}`;
  const low = item.room !== undefined && size > item.room;
  const unread = style.hide !== undefined && size * pen.scale < style.hide;
  const crowded = item.full !== undefined && widthOf(pen.ctx, item.value) > item.full;
  const wanted = unread || crowded ? (item.short ?? '') : item.value;
  return { size, value: low || !wanted ? '' : cut(pen.ctx, wanted, item.max, item.least) };
}

/** The path of the line through `points`, its corners round by `radius` where the segments are long enough. */
function trace(ctx, points, radius) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let at = 1; at < points.length - 1; at += 1) {
    const [a, b, c] = [points[at - 1], points[at], points[at + 1]];
    const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    ctx.arcTo(b.x, b.y, c.x, c.y, r);
  }
  const last = points.at(-1);
  ctx.lineTo(last.x, last.y);
}

/** The dot or the arrow at the end of a line, in the colour of the line. */
function lineEnd({ ctx, colour, scale }, { points, end }, style) {
  const [from, to] = points.slice(-2);
  ctx.fillStyle = colour(style.stroke);
  ctx.beginPath();
  if (end === 'dot') {
    ctx.arc(to.x, to.y, END.dot / scale, 0, Math.PI * 2);
  } else {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
    const [size, half] = [END.arrow / scale, END.arrow / scale / 2];
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - ux * size - uy * half, to.y - uy * size + ux * half);
    ctx.lineTo(to.x - ux * size + uy * half, to.y - uy * size - ux * half);
    ctx.closePath();
  }
  ctx.fill();
}

const SHAPES = {
  rect(pen, { rect, radius }, style) {
    pen.ctx.beginPath();
    pen.ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
    ink(pen, style);
  },
  line(pen, item, style) {
    trace(pen.ctx, item.points, (style.round ?? 0) / pen.scale);
    if (item.shade !== undefined) {
      pen.ctx.filter = SHADES[item.shade % SHADES.length];
    }
    ink(pen, item.extra ? { ...style, width: style.width + item.extra } : style);
    if (item.end) {
      lineEnd(pen, item, style);
    }
    pen.ctx.filter = 'none';
  },
  circle(pen, { x, y, r }, style) {
    pen.ctx.beginPath();
    pen.ctx.arc(x, y, r, 0, Math.PI * 2);
    ink(pen, style);
  },
  text(pen, item, style) {
    const { ctx } = pen;
    const { value } = shown(pen, item, style);
    if (value) {
      ctx.textAlign = style.align ?? 'left';
      ctx.fillStyle = pen.colour(style.fill);
      ctx.fillText(value, item.x, item.y);
    }
  },
  /** A text on a plate of its own size, from its top left corner: the name of an area over its files. */
  label(pen, item, style) {
    const { ctx } = pen;
    const { size, value } = shown(pen, { ...item, room: item.room - 2 * PLATE.y }, style);
    if (value) {
      const alpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha * 0.88;
      ctx.fillStyle = pen.colour(style.plate);
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, widthOf(ctx, value) + 2 * PLATE.x, size + 2 * PLATE.y, 2 / pen.scale);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'left';
      ctx.fillStyle = pen.colour(style.fill);
      ctx.fillText(value, item.x + PLATE.x, item.y + PLATE.y + size * 0.82);
    }
  },
};

function paint(pen, item) {
  if (item.kind === 'group') {
    const { ctx } = pen;
    ctx.save();
    const { fade } = pen;
    pen.fade = item.dim ? FAINT : fade;
    if (item.clip) {
      const { x, y, width, height } = item.clip;
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.translate(x, y);
    }
    item.items.forEach((one) => paint(pen, one));
    pen.fade = fade;
    ctx.restore();
  } else if (item.kind !== 'tip') {
    const { style, level } = look(item.cls);
    if (level <= pen.level) {
      pen.ctx.globalAlpha = (style.alpha ?? 1) * (item.dim ? FAINT : pen.fade);
      SHAPES[item.kind](pen, item, style);
    }
  }
}

/**
 * Paints `items` on `canvas` as `camera` sees them.
 * @param {HTMLCanvasElement} canvas
 * @param {Array<object>} items
 * @param {{ x: number, y: number, scale: number }} camera
 */
export function paintWorld(canvas, items, camera) {
  const ratio = globalThis.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    Object.assign(canvas, { width, height });
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const { x, y, scale } = camera;
  ctx.setTransform(scale * ratio, 0, 0, scale * ratio, x * ratio, y * ratio);
  const pen = { ctx, scale, level: Number(canvas.dataset.level), fade: 1, ...theme(canvas) };
  items.forEach((item) => paint(pen, item));
}

const inside = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

function distance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The size of the shape of `item` that `point` is on, or null; the smaller shape is the nearer one. */
function sizeAt(item, point, near) {
  if (item.kind === 'rect') {
    return inside(item.rect, point) ? item.rect.width * item.rect.height : null;
  }
  if (item.kind === 'circle') {
    return Math.hypot(point.x - item.x, point.y - item.y) <= item.r ? 0 : null;
  }
  const on =
    item.kind === 'line' && item.points.some((p, at) => at > 0 && distance(point, item.points[at - 1], p) <= near);
  return on ? 0 : null;
}

/** Every tip under `point` with the size of its shape, into `found`. */
function tipsAt(items, point, near, found) {
  for (const group of items.filter((one) => one.kind === 'group')) {
    const { clip } = group;
    if (clip && !inside(clip, point)) {
      continue;
    }
    const at = clip ? { x: point.x - clip.x, y: point.y - clip.y } : point;
    const value = group.items.find((one) => one.kind === 'tip')?.value;
    if (value) {
      const sizes = clip
        ? [clip.width * clip.height]
        : group.items.map((one) => sizeAt(one, at, near)).filter((one) => one !== null);
      found.push(...sizes.map((size) => ({ value, size })));
    }
    tipsAt(group.items, at, near, found);
  }
}

/**
 * The tip of the smallest shape under the screen point `point`, or an empty text.
 * @param {Array<object>} items
 * @param {{ x: number, y: number, scale: number }} camera
 * @param {{ x: number, y: number }} point
 */
export function tipAt(items, camera, point) {
  const world = { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
  const found = [];
  tipsAt(items, world, NEAR / camera.scale, found);
  return found.toSorted((a, b) => a.size - b.size)[0]?.value ?? '';
}
