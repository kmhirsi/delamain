const CHIP = { actor: 184, asset: 156, step: 74, least: 34, tight: 58, gap: 14, badge: 10 };
const SLIM = { below: 820, actor: 112, asset: 104, gap: 8 };
const HEAD = 30;
const DOCK = { width: 136, height: 34, gap: 8, pad: 10, head: 22, below: 14 };

const isSlim = ({ left, right }) => right - left < SLIM.below;
const chipOf = (room) => (isSlim(room) ? { ...CHIP, ...SLIM } : CHIP);

export function insetsOf({ dock, room }) {
  const chip = chipOf(room);
  return {
    left: chip.actor + 2 * chip.gap,
    right: chip.asset + chip.badge + 2 * chip.gap,
    bottom: dock ? DOCK.height + 2 * DOCK.pad + DOCK.head + DOCK.below : 0,
  };
}

function columnOf(list, { x, width, top, bottom }) {
  const step = Math.min(CHIP.step, (bottom - top) / Math.max(1, list.length));
  const start = top + Math.max(0, (bottom - top - step * list.length) / 2);
  return list.map(({ id }, at) => ({ id, x, width, y: start + step * (at + 0.5), tight: step < CHIP.tight }));
}

const headOf = (list) => (list[0] ? { x: list[0].x, y: list[0].y - (list[0].tight ? 20 : 30) } : null);

export function chipSpots({ actors, assets }, room) {
  const { left, right, top, bottom } = room;
  const chip = chipOf(room);
  const span = { top: top + HEAD, bottom: Math.max(top + HEAD + CHIP.least, bottom) };
  const from = columnOf(actors, { x: left + chip.gap, width: chip.actor, ...span });
  const to = columnOf(assets, { x: right - chip.gap - chip.badge - chip.asset, width: chip.asset, ...span });
  return { from, to, slim: isSlim(room), heads: { from: headOf(from), to: headOf(to) } };
}

export function dockSpots(files, room, page = 0) {
  const insets = insetsOf({ dock: true, room });
  const x = room.left + insets.left;
  const wide = room.right - insets.right - x;
  const fit = Math.max(1, Math.floor((wide - 2 * DOCK.pad + DOCK.gap) / (DOCK.width + DOCK.gap)));
  const most = files.length > fit ? Math.max(1, fit - 1) : fit;
  const first = (page % Math.ceil(files.length / most)) * most;
  const shown = files.slice(first, first + most);
  const more = files.filter((file) => !shown.includes(file));
  const y = room.bottom - DOCK.below - DOCK.height - DOCK.pad;
  const spots = new Map(
    shown.map((file, at) => [
      file,
      { x: x + DOCK.pad + at * (DOCK.width + DOCK.gap), y, width: DOCK.width, height: DOCK.height },
    ]),
  );
  const cells = shown.length + (more.length > 0 ? 1 : 0);
  return {
    spots,
    more,
    moreAt: { x: x + DOCK.pad + shown.length * (DOCK.width + DOCK.gap), y, width: DOCK.width, height: DOCK.height },
    box: {
      x,
      y: y - DOCK.pad,
      width: cells * (DOCK.width + DOCK.gap) - DOCK.gap + 2 * DOCK.pad,
      height: DOCK.height + 2 * DOCK.pad,
    },
  };
}

export const screenRect = (rect, { x, y, scale }) => ({
  x: x + rect.x * scale,
  y: y + rect.y * scale,
  width: rect.width * scale,
  height: rect.height * scale,
});

export function curvesOf(threat, { from, to, rects }) {
  const points = [
    { x: from.x + from.width, y: from.y },
    ...rects.map((r) => ({ x: r.x + r.width / 2, y: r.shelf ? r.y : r.y + r.height / 2, shelf: r.shelf })),
    { x: to.x, y: to.y },
  ];
  const curves = points.slice(1).map((end, at) => {
    const start = points[at];
    const pull = Math.max(26, Math.abs(end.x - start.x) * 0.42);
    const lift = Math.max(40, Math.abs(end.y - start.y) * 0.5);
    return {
      start,
      end,
      a: start.shelf ? { x: start.x, y: start.y - lift } : { x: start.x + pull, y: start.y },
      b: end.shelf ? { x: end.x, y: end.y - lift } : { x: end.x - pull, y: end.y },
    };
  });
  return { curves, flowing: threat.state === 'guarded' ? curves.slice(0, -1) : curves };
}

const PICKED = { most: 2.6, side: 60, up: 120 };

export function pickedRect(rects, whole, room) {
  if (rects.length === 0) {
    return whole;
  }
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const width = Math.max(...rects.map((r) => r.x + r.width)) - x;
  const height = Math.max(...rects.map((r) => r.y + r.height)) - y;
  const fit = Math.min(room.width / whole.width, room.height / whole.height);
  const scale = Math.max(
    fit,
    Math.min(
      fit * PICKED.most,
      (room.width - PICKED.side) / Math.max(1, width),
      (room.height - PICKED.up) / Math.max(1, height),
    ),
  );
  const [wide, high] = [room.width / scale, room.height / scale];
  return { x: x + width / 2 - wide / 2, y: y + height / 2 - high / 2, width: wide, height: high };
}
