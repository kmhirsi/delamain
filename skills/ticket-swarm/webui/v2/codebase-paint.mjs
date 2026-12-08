// Paints the display list of `codebase-draw.mjs` on the canvas of the Codebase view (SPEC 5.10), and finds the tip under
// the pointer. Text grows with the scale; lines, edges and dashes keep their width on the screen.

/** The look of each class; `fill` and `stroke` are colour tokens of the page, `width` and `dash` screen pixels. */
const STYLE = {
  'cb-part': { fill: 'panel', stroke: 'line', width: 1.5 },
  'cb-part.stray': { dash: [6, 4] },
  'cb-part.focus': { stroke: 'blue' },
  'cb-part-name': { fill: 'text', size: 22, weight: 600 },
  'cb-state': { fill: 'text', size: 12, align: 'right' },
  'cb-state.good': { fill: 'green' },
  'cb-state.warn': { fill: 'amber' },
  'cb-state.bad': { fill: 'red' },
  'cb-part-purpose': { fill: 'muted', size: 12 },
  'cb-part-surface': { fill: 'text', size: 12, weight: 600 },
  'cb-part-face': { fill: 'muted', size: 11 },
  'cb-no-face': { stroke: 'amber', width: 3, dash: [6, 4] },
  'cb-file': { fill: 'raised', stroke: 'line', width: 1 },
  'cb-file.face': { stroke: 'blue', width: 1.5 },
  'cb-file.around': { stroke: 'amber', width: 1.5 },
  'cb-file.tint-green': { fill: 'cb-tint-green' },
  'cb-file.tint-amber': { fill: 'cb-tint-amber' },
  'cb-file.tint-red': { fill: 'cb-tint-red' },
  'cb-file-name': { fill: 'text', size: 5 },
  'cb-file-text': { fill: 'muted', size: 3.5 },
  'cb-area': { stroke: 'faint', width: 1 },
  'cb-area-tag': { fill: 'panel', alpha: 0.85 },
  'cb-area-name': { fill: 'text', size: 8, weight: 600 },
  'cb-area-purpose': { fill: 'muted', size: 4.5 },
  'cb-tag': { fill: 'panel', stroke: 'blue', width: 1 },
  'cb-tag.unused': { stroke: 'amber', dash: [4, 3] },
  'cb-tag-name': { fill: 'text', size: 6 },
  'cb-package-box': { fill: 'panel', stroke: 'line', width: 1 },
  'cb-package-name': { fill: 'text', size: 7, mono: true },
  'cb-user': { fill: 'panel', stroke: 'blue', width: 1.5 },
  'cb-story': { fill: 'panel', stroke: 'blue', width: 1 },
  'cb-story.no-path': { stroke: 'amber', dash: [4, 3] },
  'cb-story.traced': { fill: 'raised', width: 2.5 },
  'cb-story-name': { fill: 'text', size: 11 },
  'cb-story-wire': { stroke: 'blue', width: 1, alpha: 0.6 },
  'cb-group': { fill: 'muted', size: 11, weight: 600 },
  'cb-divider': { stroke: 'line', width: 1, dash: [8, 6] },
  'cb-caption': { fill: 'muted', size: 12 },
  'cb-caption.end': { align: 'right' },
  'cb-wire-line': { stroke: 'grey', width: 1.2, alpha: 0.75 },
  'cb-wire-line.around': { stroke: 'amber' },
  'cb-wire-line.no-interface': { stroke: 'amber', dash: [5, 4] },
  'cb-wire-line.forbidden': { stroke: 'red', width: 2 },
  'cb-path': { stroke: 'blue', width: 2.5 },
  'cb-path.unclear': { stroke: 'amber', dash: [7, 5] },
  'cb-mark': { fill: 'blue', stroke: 'canvas', width: 1.5 },
  'cb-mark.unclear': { fill: 'amber' },
  'cb-pin': { fill: 'amber', stroke: 'canvas', width: 1.5 },
  'cb-pin.error': { fill: 'red' },
  'cb-pin.info': { fill: 'blue' },
  'cb-pin-n': { fill: 'on-solid', size: 8, weight: 700, align: 'center' },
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

const SHAPES = {
  rect(pen, { rect, radius }, style) {
    pen.ctx.beginPath();
    pen.ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
    ink(pen, style);
  },
  line(pen, { points }, style) {
    pen.ctx.beginPath();
    points.forEach((p, at) => pen.ctx[at === 0 ? 'moveTo' : 'lineTo'](p.x, p.y));
    ink(pen, style);
  },
  circle(pen, { x, y, r }, style) {
    pen.ctx.beginPath();
    pen.ctx.arc(x, y, r, 0, Math.PI * 2);
    ink(pen, style);
  },
  text({ ctx, colour, sans, mono }, { x, y, value, size }, style) {
    ctx.font = `${style.weight ?? 400} ${size ?? style.size}px ${style.mono ? mono : sans}`;
    ctx.textAlign = style.align ?? 'left';
    ctx.fillStyle = colour(style.fill);
    ctx.fillText(value, x, y);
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
