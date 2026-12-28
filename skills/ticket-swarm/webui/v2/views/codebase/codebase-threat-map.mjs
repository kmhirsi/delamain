import { baseName, openAt, shieldsOf, tintsOf } from './codebase-threats.mjs';
import { chipSpots, curvesOf, dockSpots, screenRect } from './codebase-threat-layout.mjs';
import { theme } from './codebase-paint.mjs';
import { h } from '../../shell/dom.mjs';

const INKS = { open: 'red', accepted: 'amber', guarded: 'green', in: 'blue', danger: 'amber', out: 'purple' };
const ORDER = ['guarded', 'accepted', 'open'];
const LEAST = 9;
const NAMED = { width: 26, height: 14 };
const FULL = { loud: 0.88, out: 0.32 };
const FRAME_MS = 40;
const HOLE = [5, 4];
const DASH = { flow: 26, picked: 17 };

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function inksOf(canvas) {
  const { colour } = theme(canvas);
  const names = [...new Set(Object.values(INKS))];
  return { ...Object.fromEntries(names.map((name) => [name, colour(name)])), ring: colour('panel') };
}

function drawTile(ctx, r, { colour, full, dashed }) {
  const grow = Math.max(0, (LEAST - Math.min(r.width, r.height)) / 2);
  const big = r.width >= NAMED.width && r.height >= NAMED.height;
  ctx.setLineDash([]);
  ctx.fillStyle = colour;
  ctx.globalAlpha = big ? 0.18 : full;
  ctx.beginPath();
  ctx.roundRect(r.x - grow, r.y - grow, r.width + 2 * grow, r.height + 2 * grow, 3);
  ctx.fill();
  if (big) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.setLineDash(dashed ? HOLE : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawShield(ctx, r, { colour, ring, size }) {
  const x = r.x + r.width / 2;
  const y = r.shelf ? r.y - size : r.y + r.height / 2;
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  ctx.strokeStyle = ring;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.85, y - size * 0.6);
  ctx.quadraticCurveTo(x + size * 0.9, y + size * 0.5, x, y + size);
  ctx.quadraticCurveTo(x - size * 0.9, y + size * 0.5, x - size * 0.85, y - size * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function trace(ctx, curves) {
  ctx.beginPath();
  if (curves.length > 0) {
    ctx.moveTo(curves[0].start.x, curves[0].start.y);
  }
  for (const { a, b, end } of curves) {
    ctx.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
  }
  ctx.stroke();
}

function drawLine(ctx, { state, curves, flowing, strong, picked }, colour, now) {
  const open = state === 'open';
  ctx.strokeStyle = colour;
  ctx.lineCap = 'butt';
  ctx.globalAlpha = strong ? 0.95 : 0.32;
  ctx.lineWidth = open ? 2.6 : 1.7;
  ctx.setLineDash(state === 'accepted' ? [7, 6] : []);
  trace(ctx, curves);
  if (!strong) {
    return;
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = 'round';
  ctx.lineWidth = picked ? 6 : 4.4;
  ctx.setLineDash([0.1, picked ? DASH.picked : DASH.flow]);
  ctx.lineDashOffset = -now / (open ? 17 : 26);
  trace(ctx, flowing);
  ctx.lineDashOffset = 0;
}

const px = (value) => (value ? `${value}px` : '');
const seat = (node, { x, y, width, height }) =>
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: px(width), height: px(height) });
const cut = (node, clipPath) => Object.assign(node.style, { clipPath });

export function threatMap({ base, camera, rectOf, room, go, open, unfold }) {
  const canvas = h('canvas', { class: 'th-lines', 'aria-hidden': 'true' });
  const chips = h('div', { class: 'th-chips' });
  const shelf = h('span', { class: 'th-dock' });
  const el = h('div', { class: 'th-map', hidden: true }, shelf, canvas, chips);
  const nodes = { chips: new Map(), tags: new Map(), more: null, heads: {} };
  let now = null;
  let hot = null;
  let frame = 0;
  let painted = 0;
  let spots = new Map();
  let dock = null;
  let page = 0;
  let inks = {};

  const rectAt = (file) => {
    const world = rectOf(file);
    if (world) {
      return screenRect(world, camera());
    }
    const shelved = dock?.spots.get(file) ?? (dock?.more.includes(file) ? dock.moreAt : null);
    return shelved && { ...shelved, shelf: true };
  };

  const linesNow = () => {
    if (!now.lines) {
      return [];
    }
    return now.threats
      .toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))
      .flatMap((threat) => {
        const [from, to] = [spots.get(threat.from), spots.get(threat.to)];
        const files = [...tintsOf([threat]).keys()];
        const rects = files.map(rectAt).filter(Boolean);
        if (!from || !to || rects.length === 0) {
          return [];
        }
        const picked = now.picked === threat.id;
        const strong = picked || now.who !== null || hot === threat.id || threat.state === 'open';
        return [{ state: threat.state, picked, strong, ...curvesOf(threat, { from, to, rects }) }];
      });
  };

  const eachTile = (files, one) => {
    for (const [file, state] of files) {
      const r = rectAt(file);
      if (r) {
        one(r, inks[INKS[state]], { state, file });
      }
    }
  };

  const paint = (at) => {
    const ratio = globalThis.devicePixelRatio || 1;
    const [width, height] = [Math.round(base.clientWidth * ratio), Math.round(base.clientHeight * ratio)];
    if (canvas.width !== width || canvas.height !== height) {
      Object.assign(canvas, { width, height });
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, base.clientWidth, base.clientHeight);
    eachTile(now.tints, (r, colour, { state, file }) =>
      r.shelf ? null : drawTile(ctx, r, { colour, full: FULL[state] ?? FULL.loud, dashed: now.holes.has(file) }),
    );
    const lines = linesNow();
    for (const line of lines) {
      drawLine(ctx, line, inks[INKS[line.state]], at);
    }
    eachTile(shieldsOf(now.threats), (r, colour) =>
      drawShield(ctx, r, { colour, ring: inks.ring, size: now.picked ? 14 : 10 }),
    );
    el.dataset.lines = String(lines.length);
    return lines.some((line) => line.strong);
  };

  const run = (at) => {
    if (!el.isConnected || el.hidden) {
      frame = 0;
      return;
    }
    if (at - painted >= FRAME_MS) {
      painted = at;
      paint(at);
    }
    frame = requestAnimationFrame(run);
  };

  const wake = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    inks = inksOf(canvas);
    if (paint(performance.now()) && !still()) {
      frame = requestAnimationFrame(run);
    }
  };

  const chipOf = (one, side) => {
    const n = side === 'to' ? openAt(now.all, one.id) : 0;
    const chip = h(
      'button',
      { type: 'button', class: 'th-chip', 'data-who': one.id, title: one.does ? `${one.name}: ${one.does}` : one.name },
      h('b', {}, one.name),
      one.does ? h('small', {}, one.does) : null,
      n > 0 ? h('i', { class: 'th-badge', 'aria-label': `${n} open` }, String(n)) : null,
    );
    chip.addEventListener('click', () => go(one.id));
    return chip;
  };

  const tagOf = (file, kind) => {
    const holed = now.packages.get(file);
    const words = holed
      ? [baseName(holed.name), `${holed.name} ${holed.version}: known holes`]
      : [baseName(file), file];
    const tag = h('button', { type: 'button', class: 'th-tag', 'data-kind': kind, title: words[1] }, words[0]);
    tag.addEventListener('click', () => (holed ? unfold(file) : open(file)));
    return tag;
  };

  const build = () => {
    const { model } = now;
    nodes.chips = new Map(
      !now.sides
        ? []
        : [
            ...model.actors.map((one) => [one.id, chipOf(one, 'from')]),
            ...model.assets.map((one) => [one.id, chipOf(one, 'to')]),
          ],
    );
    nodes.heads = {
      from: h('span', { class: 'th-head' }, 'From whom'),
      to: h('span', { class: 'th-head' }, 'What we protect'),
    };
    nodes.tags = new Map(now.dock.map((file) => [file, tagOf(file, 'dock')]));
    if (now.picked) {
      for (const file of now.tints.keys()) {
        if (!nodes.tags.has(file)) {
          nodes.tags.set(file, tagOf(file, 'tile'));
        }
      }
    }
    shelf.hidden = now.dock.length === 0;
    nodes.more = h('button', { type: 'button', class: 'th-tag th-more' });
    nodes.more.addEventListener('click', () => {
      page += 1;
      place();
    });
    chips.replaceChildren(
      ...(now.dock.length > 0
        ? [
            h(
              'span',
              { class: 'th-head th-dock-head' },
              now.packages.size > 0 ? 'Packages, build and release' : 'Build and release',
            ),
          ]
        : []),
      ...(nodes.chips.size > 0 ? Object.values(nodes.heads) : []),
      ...nodes.chips.values(),
      ...nodes.tags.values(),
      ...(now.dock.length > 0 ? [nodes.more] : []),
    );
  };

  const placeDock = (space) => {
    dock = now.dock.length > 0 ? dockSpots(now.dock, space, page) : null;
    if (!dock) {
      return;
    }
    seat(shelf, dock.box);
    seat(chips.querySelector('.th-dock-head'), { x: dock.box.x, y: dock.box.y - 4 });
    seat(nodes.more, dock.moreAt);
    nodes.more.hidden = dock.more.length === 0;
    nodes.more.textContent = `+${dock.more.length} more`;
    nodes.more.title = dock.more.map((file) => now.packages.get(file)?.name ?? file).join('\n');
  };

  const placeChips = (space) => {
    const laid = chipSpots(now.model, space);
    spots = new Map([...laid.from, ...laid.to].map((one) => [one.id, one]));
    const used = new Set(now.threats.flatMap((one) => [one.from, one.to]));
    for (const [id, chip] of nodes.chips) {
      const spot = spots.get(id);
      seat(chip, spot);
      chip.toggleAttribute('data-tight', spot.tight);
      chip.toggleAttribute('data-slim', laid.slim);
      chip.toggleAttribute('data-dim', now.lines && !used.has(id));
      chip.toggleAttribute('data-out', now.dropped.has(id));
      chip.setAttribute('aria-pressed', String(now.who === id));
    }
    for (const [side, head] of Object.entries(nodes.heads)) {
      if (laid.heads[side] && head.isConnected) {
        seat(head, laid.heads[side]);
      }
    }
  };

  const placeTags = () => {
    for (const [file, tag] of nodes.tags) {
      const docked = tag.dataset.kind === 'dock';
      const r = docked ? dock.spots.get(file) : rectAt(file);
      tag.hidden = !r;
      if (r && docked) {
        seat(tag, r);
        tag.dataset.state = now.tints.get(file) ?? '';
      } else if (r) {
        seat(tag, { x: r.x + r.width / 2, y: r.y - 14 });
        tag.dataset.state = now.tints.get(file);
      }
    }
  };

  const place = () => {
    if (!now || el.hidden || !camera()) {
      return;
    }
    const space = room();
    placeDock(space);
    placeChips(space);
    placeTags();
    const right = Math.max(0, base.clientWidth - space.right + space.inset.right);
    cut(base, now.sides ? `inset(0 ${right}px 0 ${space.left + space.inset.left - 6}px)` : '');
    wake();
  };

  const show = (next) => {
    now = next;
    el.hidden = next === null;
    base.toggleAttribute('data-back', Boolean(next?.lines));
    if (next === null) {
      cut(base, '');
      cancelAnimationFrame(frame);
      return;
    }
    build();
    place();
  };

  const point = (id) => {
    if (id !== hot) {
      hot = id;
      if (now) {
        wake();
      }
    }
  };

  return { el, show, place, point };
}
