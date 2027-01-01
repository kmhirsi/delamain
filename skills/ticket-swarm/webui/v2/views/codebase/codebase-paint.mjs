import { LANGUAGES, logoOf } from './codebase-language.mjs';
import { ICON_ROOM, badgeSpots, nameSizeAt } from './codebase-badges.mjs';
import { ICONS, MARK_MOST, MARKS, markLeft } from './codebase-marks.mjs';

const STYLE = {
  'cb-part': { fill: 'panel', stroke: 'line', width: 1.5 },
  'cb-part.stray': { stroke: 'amber', dash: [6, 4] },
  'cb-part.asset': { stroke: 'cb-asset' },
  'cb-part.focus': { stroke: 'blue' },
  'cb-part-name': { fill: 'text', weight: 600 },
  'cb-part-name.soft': { fill: 'muted' },
  'cb-part-name.stray': { fill: 'amber' },
  'cb-outside-name': { fill: 'text', size: 13, px: 13, most: 60, weight: 600 },
  'cb-bar': { stroke: 'blue', width: 6 },
  'cb-bar.around': { stroke: 'cb-around' },
  'cb-share': { fill: 'muted' },
  'cb-logo': { fill: 'cb-logo-plate' },
  'cb-glyph': { stroke: 'muted', width: 1.4 },
  'cb-glyph.calm': { stroke: 'cb-wire-out' },
  'cb-glyph.warn': { stroke: 'amber' },
  'cb-glyph.bad': { stroke: 'red' },
  'cb-glyph.info': { stroke: 'blue' },
  'cb-glyph.good': { stroke: 'green' },
  'cb-hit': {},
  'cb-part-purpose': { fill: 'muted', size: 12, px: 8.5, most: 13, hide: 7 },
  'cb-no-face': { stroke: 'amber', width: 4, dash: [5, 3] },
  'cb-file': { fill: 'cb-file', stroke: 'panel', width: 1.25 },
  'cb-file.big': { fill: 'cb-file-big' },
  'cb-file.quiet': { fill: 'cb-file-quiet' },
  'cb-change': {},
  'cb-file-delta': { fill: 'text', size: 5, px: 10, most: 7, weight: 600 },
  'cb-file.face': { fill: 'cb-file-face' },
  'cb-dot': { fill: 'cb-around' },
  'cb-hot': { fill: 'cb-file-big', stroke: 'cb-wire', width: 2 },
  'cb-hot.self': { stroke: 'text' },
  'cb-hot.around': { stroke: 'cb-around' },
  'cb-hot.no-interface': { stroke: 'amber' },
  'cb-hot.forbidden': { stroke: 'red' },
  'cb-hot.read': { stroke: 'green' },
  'cb-hot.outside': { stroke: 'cb-wire-out' },
  'cb-fold': { fill: 'panel', stroke: 'line', width: 1.25, dash: [5, 4] },
  'cb-fold-icon': { stroke: 'muted', width: 1.75 },
  'cb-file.tint-green': { fill: 'cb-tint-green' },
  'cb-file.tint-amber': { fill: 'cb-tint-amber' },
  'cb-file.tint-red': { fill: 'cb-tint-red' },
  'cb-file-name': { fill: 'text', size: 5, px: 10, most: 8 },
  'cb-file-text': { fill: 'muted', size: 3.5 },
  'cb-area': { stroke: 'panel', width: 3 },
  'cb-area-name': { fill: 'text', size: 8, weight: 600, px: 11, most: 16, hide: 6.5 },
  'cb-area-tag': { fill: 'text', size: 7, weight: 600, px: 9.5, most: 11, hide: 6.5, plate: 'panel' },
  'cb-tag': { fill: 'cb-tag-fill', stroke: 'blue', width: 1 },
  'cb-tag-name.out': { mono: true, hide: 6 },
  'cb-tag.unused': { fill: 'panel', stroke: 'amber', dash: [4, 3] },
  'cb-tag-name': { fill: 'text', size: 6, px: 9, most: 6.6, hide: 6.5 },
  'cb-op': { fill: 'cb-op' },
  'cb-op.hard': { fill: 'cb-op-hard' },
  'cb-op.undeclared': { fill: 'panel', stroke: 'amber', width: 1, dash: [3, 2] },
  'cb-tray-lead': { stroke: 'green', width: 1.75, dash: [2.5, 2.5] },
  'cb-package-box': { fill: 'panel', stroke: 'line', width: 1 },
  'cb-package-name': { fill: 'text', size: 7, mono: true },
  'cb-user': { fill: 'panel', stroke: 'blue', width: 1.5 },
  'cb-user-icon': { stroke: 'blue', width: 1.5 },
  'cb-user-wire': { stroke: 'blue', width: 1.75, alpha: 0.8, round: 7 },
  'cb-story': { fill: 'panel', stroke: 'blue', width: 1 },
  'cb-story.no-path': { stroke: 'amber', dash: [4, 3] },
  'cb-story.traced': { fill: 'raised', width: 2.5 },
  'cb-story-name': { fill: 'text', size: 4.8, px: 8.5, most: 5.6 },
  'cb-story-wire': { stroke: 'blue', width: 1, alpha: 0.7, round: 5 },
  'cb-group': { fill: 'muted', size: 5, weight: 600, px: 8.5, most: 6.5 },
  'cb-divider': { stroke: 'line', width: 1, dash: [8, 6] },
  'cb-divider.dev': { stroke: 'muted', width: 1.5, dash: [9, 6], alpha: 0.7 },
  'cb-caption': { fill: 'faint', stroke: 'faint', width: 1.25, weight: 600 },
  'cb-wire-line': { stroke: 'cb-wire', width: 1.25, round: 7 },
  'cb-wire-line.around': { stroke: 'cb-around', width: 1.5 },
  'cb-wire-line.no-interface': { stroke: 'cb-wire-soft', width: 1, dash: [4, 4] },
  'cb-wire-line.forbidden': { stroke: 'red', width: 2 },
  'cb-wire-line.outside': { stroke: 'cb-wire-out', width: 1, dash: [2, 3] },
  'cb-wire-line.read': { stroke: 'cb-data', width: 1, dash: [4, 3] },
  'cb-wire-line.ring': { stroke: 'amber' },
  'cb-hot.ring': { stroke: 'amber' },
  'cb-wire-line.link': { width: 2, dash: [] },
  'cb-outside': { fill: 'canvas', stroke: 'cb-wire-out', width: 1.25 },
  'cb-outside.lit': { width: 3 },
  'cb-data': { fill: 'canvas', stroke: 'cb-data', width: 1.25 },
  'cb-data.lit': { width: 3 },
  'cb-data-ear': { stroke: 'cb-data', width: 1.25 },
  'cb-data-line': { stroke: 'cb-data', width: 2, round: 7 },
  'cb-data-line.rest': { width: 1, dash: [2, 3], alpha: 0.7 },
  'cb-file.data': { fill: 'canvas', stroke: 'cb-data', dash: [3, 2] },
  'cb-part.lit': { stroke: 'blue', width: 2.5 },
  'cb-path': { stroke: 'blue', width: 2.5, round: 7 },
  'cb-path.unclear': { stroke: 'amber', dash: [7, 5] },
  'cb-mark': { fill: 'blue', stroke: 'canvas', width: 1.5 },
  'cb-mark.unclear': { fill: 'amber' },
  'cb-pin': { fill: 'amber', stroke: 'canvas', width: 1.5 },
  'cb-pin.error': { fill: 'red' },
  'cb-pin.info': { fill: 'blue' },
  'cb-pin-n': { fill: 'on-solid', size: 8, weight: 700, align: 'center' },
  'cb-wire-n': { fill: 'text', size: 7, weight: 600, px: 11, most: 26, plate: 'canvas' },
  'cb-wire-n.around': { fill: 'cb-around' },
  'cb-wire-n.forbidden': { fill: 'red' },
  'cb-wire-n.read': { fill: 'green' },
  'cb-more': { fill: 'muted', size: 6, align: 'center' },
  'cb-work': { fill: 'blue', stroke: 'canvas', width: 1 },
  'cb-reading': { stroke: 'blue', width: 2.5 },
  'cb-work-n': { fill: 'on-solid', size: 7, weight: 700, align: 'center' },
  'cb-impact': { stroke: 'amber', width: 2.5 },
  'cb-impact.remove': { stroke: 'red', dash: [5, 3] },
  'cb-impact.new': { stroke: 'green' },
  'cb-pick': { stroke: 'text', width: 3 },
  'cb-open': { stroke: 'blue', width: 1.5 },
  'cb-open.at': { width: 3 },
  'cb-open.dirty': { stroke: 'amber' },
  'cb-open.agent': { stroke: 'purple', dash: [4, 3] },
  'cb-open.pulsed': { stroke: 'blue', width: 5 },
  'cb-unsaved': { fill: 'amber', stroke: 'canvas', width: 1 },
  'cb-impact-badge': { fill: 'amber', stroke: 'canvas', width: 1 },
  'cb-impact-badge.remove': { fill: 'red' },
  'cb-impact-badge.new': { fill: 'green' },
  'cb-impact-badge-n': { fill: 'on-solid', size: 7, weight: 700, align: 'center' },
  'cb-impact-chip': { fill: 'cb-tint-green', stroke: 'green', width: 1.5, dash: [4, 2] },
  'cb-impact-chip.edit': { fill: 'cb-tint-amber', stroke: 'amber' },
  'cb-impact-chip.remove': { fill: 'cb-tint-red', stroke: 'red' },
  'cb-impact-chip-n': { fill: 'text', size: 5, weight: 600, px: 8.5, most: 6.5, mono: true },
  'cb-impact-tag': { fill: 'raised', stroke: 'amber', width: 1.25 },
  'cb-impact-tag.new': { stroke: 'green' },
  'cb-impact-tag-n': { fill: 'text', size: 7, weight: 700, align: 'center', mono: true },
  'cb-impact-tag-n.big': { size: 12 },
};
const JUDGED = { respected: 'green', missing: 'red', off: 'amber', extra: 'amber' };
for (const [state, tone] of Object.entries(JUDGED)) {
  STYLE[`cb-impact.${state}`] = { stroke: tone, dash: [] };
  STYLE[`cb-impact-badge.${state}`] = { fill: tone };
  STYLE[`cb-impact-chip.${state}`] = { fill: `cb-tint-${tone}`, stroke: tone };
  STYLE[`cb-impact-tag.${state}`] = { stroke: tone };
}
const CHANGED = { staged: 'blue', new: 'green', gone: 'red', clash: 'red', b: 'purple' };
STYLE['gp-fill'] = { fill: 'amber', alpha: 0.3 };
STYLE['gp-line'] = { stroke: 'amber', width: 2 };
STYLE['gp-focus'] = { stroke: 'text', width: 2.5 };
for (const [state, tone] of Object.entries(CHANGED)) {
  STYLE[`gp-fill.${state}`] = { fill: tone };
  STYLE[`gp-line.${state}`] = { stroke: tone, ...(state === 'gone' ? { dash: [4, 3] } : {}) };
}
for (const { id } of LANGUAGES) {
  STYLE[`cb-file.lang-${id}`] = { fill: `cb-lang-${id}` };
}
const TONES = { bad: 'red', warn: 'amber', calm: 'muted' };
const FAINT = 0.22;
const LEVEL_OF_CLASS = { l2: 2, l3: 3 };
const NEAR = 4;

function look(cls) {
  const [base, ...rest] = cls.split(' ');
  const level = Math.max(1, ...rest.map((one) => LEVEL_OF_CLASS[one] ?? 1));
  const most = rest.includes('l1') ? 1 : Infinity;
  return { style: Object.assign({}, STYLE[base], ...rest.map((one) => STYLE[`${base}.${one}`])), level, most };
}

export function theme(canvas) {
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

function ink({ ctx, colour, scale }, style) {
  if (style.fill) {
    ctx.fillStyle = colour(style.fill);
    if (style.alpha) {
      const held = ctx.globalAlpha;
      ctx.globalAlpha = held * style.alpha;
      ctx.fill();
      ctx.globalAlpha = held;
    } else {
      ctx.fill();
    }
  }
  if (style.stroke) {
    ctx.strokeStyle = colour(style.stroke);
    ctx.lineWidth = style.width / scale;
    ctx.setLineDash((style.dash ?? []).map((one) => one / scale));
    ctx.stroke();
  }
}

const END = { dot: 2.75, arrow: 6 };
const PLATE = { x: 3, y: 2 };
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

function sizeOf({ scale }, item, style) {
  const size = item.size ?? style.size;
  return style.px ? Math.min(item.most ?? style.most ?? size, Math.max(size, style.px / scale)) : size;
}

function shown(pen, item, style) {
  const size = sizeOf(pen, item, style);
  pen.ctx.font = `${style.weight ?? 400} ${size}px ${style.mono ? pen.mono : pen.sans}`;
  const low = item.room !== undefined && size > item.room;
  const unread = style.hide !== undefined && size * pen.scale < style.hide;
  const crowded = item.full !== undefined && widthOf(pen.ctx, item.value) > item.full;
  const wanted = unread || crowded ? (item.short ?? '') : item.value;
  return { size, value: low || !wanted ? '' : cut(pen.ctx, wanted, item.max, item.least) };
}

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

const LOGO = { px: 13, least: 9, share: 7 };
const GLYPH = { px: 12, least: 6 };
const logos = new Map();
let last = null;
let again = 0;

function logoImage(src) {
  if (!logos.has(src) && globalThis.Image) {
    const entry = { img: new Image(), ready: false };
    entry.img.addEventListener('load', () => {
      entry.ready = true;
      cancelAnimationFrame(again);
      again = requestAnimationFrame(() => {
        if (last?.canvas.isConnected) {
          paintWorld(last.canvas, last.items, last.camera);
        }
      });
    });
    entry.img.src = src;
    logos.set(src, entry);
  }
  const found = logos.get(src);
  return found?.ready ? found.img : null;
}

export function headFit({ room, full, short, logo, logos: count, shares, gap, far = false }) {
  const logosWidth = (n, withShares) => {
    if (n === 0) {
      return 0;
    }
    const texts = withShares ? shares.slice(0, n).reduce((sum, one) => sum + logo * 0.22 + one, 0) : 0;
    return n * logo + (n - 1) * logo * 0.4 + texts;
  };
  const states = [...(full === null || short === null ? [] : ['full']), ...(short === null ? [null] : ['short'])];
  const sets = [
    ...(shares && count > 1 ? [{ n: count, shares: true }] : []),
    ...(count > 0 ? [{ n: count, shares: false }] : []),
    ...(count > 1 ? [{ n: 1, shares: false }] : []),
  ];
  const none = { n: 0, shares: false };
  const order = [];
  const alone = [];
  for (const state of states) {
    for (const set of sets) {
      order.push({ state, set });
    }
    (far ? alone : order).push({ state, set: none });
  }
  order.push(...alone);
  const widthOfState = { full, short, null: 0 };
  for (const { state, set } of order) {
    const between = state === null || set.n === 0 ? 0 : gap;
    const width = logosWidth(set.n, set.shares) + between + widthOfState[state];
    if (width <= room) {
      return { state, logos: set.n, shares: set.shares, width };
    }
  }
  return { state: null, logos: 0, shares: false, width: 0 };
}

const paths = new Map();
const pathOf = (d) => paths.get(d) ?? paths.set(d, new Path2D(d)).get(d);

const CAPTION_PX = 12;

function drawIcon(pen, { x, y, size, stroke, width }, mark) {
  const { ctx, scale } = pen;
  const unit = size / 16;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(unit, unit);
  ctx.strokeStyle = pen.colour(stroke);
  ctx.lineWidth = width / (scale * unit);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.stroke(pathOf(ICONS[mark] ?? MARKS[mark].path));
  ctx.restore();
}

function drawBadge(pen, { id, n, rect }, on) {
  const { ctx, scale } = pen;
  const tone = TONES[MARKS[id].tone];
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, rect.height / 2);
  ctx.fillStyle = pen.colour(`cb-badge-${tone}${on ? '-on' : ''}`);
  ctx.fill();
  ctx.setLineDash([]);
  ctx.strokeStyle = pen.colour(tone);
  ctx.lineWidth = (on ? 2 : 1) / scale;
  ctx.stroke();
  const size = rect.height * 0.68;
  const inset = (rect.height - size) / 2;
  const left = n === undefined ? (rect.width - size) / 2 : inset * 1.7;
  drawIcon(pen, { x: rect.x + left, y: rect.y + inset, size, stroke: tone, width: 1.5 }, id);
  if (n !== undefined) {
    ctx.font = `700 ${rect.height * 0.7}px ${pen.sans}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = pen.colour(tone);
    ctx.fillText(String(n), rect.x + left + size + inset, rect.y + rect.height * 0.75);
  }
}

function drawLogos(pen, langs, { x: from, y, right, size }) {
  if (langs.length === 0) {
    return;
  }
  const { ctx, scale } = pen;
  const logo = Math.min(size * 0.95, Math.max(size * 0.62, LOGO.px / scale));
  const gap = size * 0.35;
  const shareSize = logo * 0.6;
  const shareFont = `500 ${shareSize}px ${pen.sans}`;
  ctx.font = shareFont;
  const shares = shareSize * scale >= LOGO.share ? langs.map((one) => widthOf(ctx, one.share)) : null;
  const room = right - from - gap;
  const fit = headFit({ room, full: null, short: null, logo, logos: langs.length, shares, gap });
  const top = y - size * 0.36 - logo / 2;
  let x = from + gap;
  for (const [at, lang] of langs.slice(0, fit.logos).entries()) {
    ctx.fillStyle = pen.colour(STYLE['cb-logo'].fill);
    ctx.beginPath();
    ctx.roundRect(x, top, logo, logo, logo * 0.2);
    ctx.fill();
    const image = logoImage(logoOf(lang.id));
    if (image) {
      const inset = logo * 0.1;
      ctx.drawImage(image, x + inset, top + inset, logo - 2 * inset, logo - 2 * inset);
    }
    x += logo;
    if (fit.shares) {
      ctx.font = shareFont;
      ctx.textAlign = 'left';
      ctx.fillStyle = pen.colour(STYLE['cb-share'].fill);
      ctx.fillText(lang.share, x + logo * 0.22, top + logo / 2 + shareSize * 0.36);
      x += logo * 0.22 + shares[at];
    }
    x += logo * 0.4;
  }
}

function drawDelta(pen, delta, { x: from, y, size }) {
  if (!delta) {
    return null;
  }
  const { ctx } = pen;
  ctx.font = `600 ${size}px ${pen.sans}`;
  ctx.textAlign = 'left';
  let x = from;
  for (const [sign, value, tone] of [
    ['+', delta.added, 'green'],
    ['−', delta.removed, 'red'],
  ]) {
    if (value > 0) {
      const said = `${sign}${value.toLocaleString('en-US')}`;
      ctx.fillStyle = pen.colour(tone);
      ctx.fillText(said, x, y);
      x += widthOf(ctx, said) + size * 0.4;
    }
  }
  return x;
}

export function changeShares({ height, lines, added, removed, least }) {
  const all = Math.max(1, lines + removed);
  const heightOf = (part, room) => (part > 0 ? Math.min(room, Math.max(least, (height * part) / all)) : 0);
  const gone = heightOf(removed, height / 2);
  return { added: heightOf(added, height - gone), removed: gone };
}

const CHANGE_PX = 2;

const SHAPES = {
  change(pen, { rect: r, lines, added, removed }) {
    const { ctx } = pen;
    const high = changeShares({ height: r.height, lines, added, removed, least: CHANGE_PX / pen.scale });
    const floor = r.y + r.height;
    ctx.fillStyle = pen.colour('cb-added');
    ctx.fillRect(r.x, floor - high.added, r.width, high.added);
    ctx.fillStyle = pen.colour('cb-removed');
    ctx.fillRect(r.x, floor - high.added - high.removed, r.width, high.removed);
    const edge = 1 / pen.scale;
    ctx.setLineDash([]);
    ctx.lineWidth = edge;
    ctx.strokeStyle = pen.colour('muted');
    ctx.strokeRect(r.x + edge, r.y + edge, Math.max(0, r.width - 2 * edge), Math.max(0, r.height - 2 * edge));
  },
  title(pen, item, style) {
    const { ctx, scale } = pen;
    const { part, langs = [] } = item;
    const { title } = part;
    const size = nameSizeAt(title.size, scale);
    let { x } = part.rect;
    if (title.icon) {
      const tone = MARKS[title.icon] ? 'green' : 'muted';
      drawIcon(pen, { x, y: title.base - size * 0.84, size: size * 0.95, stroke: tone, width: 1.5 }, title.icon);
      x += size * ICON_ROOM;
    }
    ctx.font = `${style.weight} ${size}px ${pen.sans}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = pen.colour(style.fill);
    ctx.fillText(title.text, x, title.base);
    const spots = badgeSpots(part, scale);
    spots.forEach((spot) => drawBadge(pen, spot, item.on && spot.id === 'ban'));
    const badge = spots.at(-1)?.rect;
    const end = badge ? badge.x + badge.width : x + widthOf(ctx, title.text);
    const after = drawDelta(pen, part.delta, { x: end + size * 0.4, y: title.base, size: size * 0.82 }) ?? end;
    drawLogos(pen, langs, {
      x: after,
      y: title.base,
      right: Math.max(part.rect.x + part.rect.width, part.body?.x + part.body?.width || 0),
      size,
    });
  },
  caption(pen, item, style) {
    const { ctx, scale } = pen;
    const size = CAPTION_PX / scale;
    drawIcon(pen, { x: item.x, y: item.y - size * 0.62, size: size * 1.2, ...style }, item.mark);
    ctx.font = `${style.weight} ${size}px ${pen.sans}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = pen.colour(style.fill);
    ctx.fillText(item.value, item.x + size * 1.7, item.y + size * 0.36);
  },
  icon(pen, item, style) {
    const size = item.px / pen.scale;
    drawIcon(pen, { x: item.x - size / 2, y: item.y - size / 2, size, ...style }, item.mark);
  },
  glyph(pen, item, style) {
    const { ctx, scale } = pen;
    const size = Math.min(MARK_MOST, Math.max(item.size, GLYPH.px / scale));
    if (size * scale < GLYPH.least) {
      return;
    }
    const unit = size / 16;
    ctx.save();
    ctx.translate(markLeft(item, size), item.middle - size / 2);
    ctx.scale(unit, unit);
    ctx.strokeStyle = pen.colour(style.stroke);
    ctx.lineWidth = style.width / (scale * unit);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.stroke(pathOf(MARKS[item.mark].path));
    ctx.restore();
  },
  rect(pen, { rect, radius }, style) {
    pen.ctx.beginPath();
    pen.ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
    ink(pen, style);
  },
  line(pen, item, style) {
    trace(pen.ctx, item.points, (style.round ?? 0) / pen.scale);
    ink(pen, item.extra ? { ...style, width: style.width + item.extra } : style);
    if (item.end) {
      lineEnd(pen, item, style);
    }
  },
  circle(pen, { x, y, r, px }, style) {
    pen.ctx.beginPath();
    pen.ctx.arc(x, y, px ? Math.min(r, px / pen.scale) : r, 0, Math.PI * 2);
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

const growth = ({ least }, scale) => Math.max(1, least / scale);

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
    const { scale } = pen;
    if (item.grown) {
      const by = growth(item.grown, scale);
      const { at } = item.grown;
      ctx.translate(at.x, at.y);
      ctx.scale(by, by);
      ctx.translate(-at.x, -at.y);
      pen.scale = scale * by;
    }
    item.items.forEach((one) => paint(pen, one));
    pen.scale = scale;
    pen.fade = fade;
    ctx.restore();
  } else if (item.kind !== 'tip') {
    const { style, level, most } = look(item.cls);
    if (level <= pen.level && pen.level <= most) {
      pen.ctx.globalAlpha = (style.alpha ?? 1) * (item.dim ? FAINT : pen.fade);
      SHAPES[item.kind](pen, item, style);
    }
  }
}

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
  last = { canvas, items, camera };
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

function tipsAt(items, point, near, found) {
  for (const group of items.filter((one) => one.kind === 'group')) {
    const { clip } = group;
    if (clip && !inside(clip, point)) {
      continue;
    }
    const by = group.grown ? growth(group.grown, NEAR / near) : 1;
    const from = group.grown?.at ?? { x: 0, y: 0 };
    const shrunk = { x: from.x + (point.x - from.x) / by, y: from.y + (point.y - from.y) / by };
    const at = clip ? { x: point.x - clip.x, y: point.y - clip.y } : shrunk;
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

export function tipAt(items, camera, point) {
  const world = { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
  const found = [];
  tipsAt(items, world, NEAR / camera.scale, found);
  return found.toSorted((a, b) => a.size - b.size)[0]?.value ?? '';
}
