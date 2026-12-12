// The layout of the Design view: the places of the map of the journeys on one world, and the line of each way
// between them. The places grow out of the Map as a tree, along the ways the journeys used most, each branch in a
// wedge of its own; a way that is no branch of the tree is a loop, and its line crosses between the branches.
// Pure: no DOM.

/** How wide a place is in the world: a view, and what opens over one. */
export const WIDTH = { view: 320, over: 250 };
/** How wide a place of a screen higher than wide is: a phone. */
const TALL = 190;
/** The room under the shot of a place for the bubble of its details, with the gap between the two. */
export const BUBBLE = 78;
/** The shape of a shot whose screen is not known: height over width. */
const SHAPE = 0.625;

/**
 * The size of a place in the world: its shot whole, in the shape of its screen, and its bubble under it.
 * @param {{ kind: string, size?: { width: number, height: number } | null }} place
 */
export function sizeOf(place) {
  const tall = place.size && place.size.height > place.size.width;
  const width = tall ? TALL : place.kind === 'view' ? WIDTH.view : WIDTH.over;
  const shape = place.size ? place.size.height / place.size.width : SHAPE;
  return { width, height: Math.round(width * shape) + BUBBLE };
}
/** How far the first ring of places is from the middle, and each ring after from the one before. */
const RING = { first: 760, next: 600 };
/** The world is wider than high, as the screen is. */
const WIDE = 1.3;
/** The room between a place and the end of a line, and the most a line bends. */
const GAP = 8;
const BEND = { share: 0.16, most: 140 };

/** How much the journeys used the ways between `a` and `b`, in both directions; a way of the shell counts less. */
function weight(edges, a, b) {
  return [`${a}>${b}`, `${b}>${a}`].reduce((sum, key) => {
    const uses = edges.get(key)?.uses ?? [];
    const own = uses.filter((use) => !use.shell).length;
    return sum + own * 3 + (uses.length - own);
  }, 0);
}

/**
 * The parent of each place in the tree: the place it is most used with, of those already in the tree. The root is
 * the Map, or the first place with no Map; a place with no way to the tree hangs from the root.
 * @returns {Map<string, string | null>}
 */
export function treeOf(map) {
  const edges = new Map(map.edges.map((edge) => [edge.key, edge]));
  const ids = map.places.map((place) => place.id);
  const root = ids.includes('map') ? 'map' : ids[0];
  const parent = new Map(ids.length > 0 ? [[root, null]] : []);
  while (parent.size < ids.length) {
    let best = null;
    for (const a of parent.keys()) {
      for (const b of ids) {
        const w = parent.has(b) ? 0 : weight(edges, a, b);
        if (w > (best?.w ?? 0)) {
          best = { a, b, w };
        }
      }
    }
    parent.set(best?.b ?? ids.find((id) => !parent.has(id)), best?.a ?? root);
  }
  return parent;
}

/** The point where the line from the middle of `rect` toward `point` leaves it, with a gap. */
function edgeOf(rect, point) {
  const dx = point.x - rect.x || 1e-6;
  const dy = point.y - rect.y || 1e-6;
  const t = Math.min((rect.width / 2 + GAP) / Math.abs(dx), (rect.height / 2 + GAP) / Math.abs(dy));
  return { x: rect.x + dx * t, y: rect.y + dy * t };
}

const round = (n) => Math.round(n * 10) / 10;

/**
 * The line of the way from the place `card` to the place `b`: a curve bent to its left, so the two directions of a
 * pair never share a line. It starts at the rect `start` of a control of the place when it has one, else at the side
 * of the place. `mid` is the point of the curve at its half, where its words and its marks go.
 */
function lineOf(card, b, start) {
  const a = start ?? card;
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const bend = Math.min(BEND.most, length * BEND.share);
  const control = {
    x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend,
    y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend,
  };
  // A line from a control starts in its middle: its dot says which control it is.
  const from = start ? { x: start.x, y: start.y } : edgeOf(a, control);
  const to = edgeOf(b, control);
  return {
    d: `M${round(from.x)},${round(from.y)} Q${round(control.x)},${round(control.y)} ${round(to.x)},${round(to.y)}`,
    mid: { x: round(from.x / 4 + control.x / 2 + to.x / 4), y: round(from.y / 4 + control.y / 2 + to.y / 4) },
  };
}

/**
 * The world of `map`: each place as a rect around its middle (`x`, `y`), and each way as a line.
 * @param {{ places: { id: string, kind: string }[], edges: { key: string, from: string, to: string, uses: object[] }[] }} map
 * @returns {{ places: Map<string, { x: number, y: number, width: number, height: number }>,
 *   edges: Map<string, { d: string, mid: { x: number, y: number } }> }}
 */
export function layoutMap(map) {
  const parent = treeOf(map);
  const size = new Map(map.places.map((place) => [place.id, sizeOf(place)]));
  const kids = (id) => [...parent].filter(([, p]) => p === id).map(([kid]) => kid);
  const leaves = (id) =>
    Math.max(
      1,
      kids(id).reduce((n, kid) => n + leaves(kid), 0),
    );
  const places = new Map();
  const spread = (id, from, to, depth) => {
    const reach = depth === 0 ? 0 : RING.first + (depth - 1) * RING.next;
    const angle = (from + to) / 2;
    places.set(id, {
      x: round(Math.cos(angle) * reach * WIDE),
      y: round(Math.sin(angle) * reach),
      ...size.get(id),
    });
    const total = kids(id).reduce((n, kid) => n + leaves(kid), 0);
    let at = from;
    for (const kid of kids(id)) {
      const share = ((to - from) * leaves(kid)) / total;
      spread(kid, at, at + share, depth + 1);
      at += share;
    }
  };
  const root = [...parent].find(([, p]) => p === null)?.[0];
  if (root !== undefined) {
    // The first branch points up, and the others follow as the hands of a clock.
    spread(root, -Math.PI / 2, (Math.PI * 3) / 2, 0);
  }
  const layout = { places, edges: new Map() };
  for (const edge of map.edges) {
    // A way starts at the control that takes it, when the shot of its place has it.
    const spot = map.places.find((place) => place.id === edge.from)?.spots?.find((one) => one.way === edge.key);
    layout.edges.set(edge.key, lineFrom(layout, edge, spot?.box ?? null));
  }
  return layout;
}

/** The rect, in the world, of the control at `box` (in shares of the screen) on the shot of the place at `rect`. */
export function boxRect(rect, box) {
  const high = rect.height - BUBBLE;
  return {
    x: round(rect.x - rect.width / 2 + (box.x + box.w / 2) * rect.width),
    y: round(rect.y - rect.height / 2 + (box.y + box.h / 2) * high),
    width: box.w * rect.width,
    height: box.h * high,
  };
}

/**
 * The line of the way `edge` on `layout`, from the control at `box` on the shot of its place; from the side of the
 * place with no box.
 * @param {{ from: string, to: string }} edge
 * @param {{ x: number, y: number, w: number, h: number } | null} box
 */
export function lineFrom(layout, edge, box) {
  const from = layout.places.get(edge.from);
  return lineOf(from, layout.places.get(edge.to), box ? boxRect(from, box) : undefined);
}

/**
 * The rect around the places `ids` of `layout`; null when it has none of them.
 * @returns {{ x: number, y: number, width: number, height: number } | null} `x` and `y`: its left and its top
 */
export function rectOf(layout, ids) {
  const rects = ids.map((id) => layout.places.get(id)).filter(Boolean);
  if (rects.length === 0) {
    return null;
  }
  const left = Math.min(...rects.map((r) => r.x - r.width / 2));
  const top = Math.min(...rects.map((r) => r.y - r.height / 2));
  const right = Math.max(...rects.map((r) => r.x + r.width / 2));
  const bottom = Math.max(...rects.map((r) => r.y + r.height / 2));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The camera that shows `rect` in the middle of `viewport` with `room` around it, at the scale `most` at the most.
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @param {{ width: number, height: number }} viewport
 * @param {{ room?: number, most?: number }} [options]
 * @returns {{ x: number, y: number, scale: number }}
 */
export function frameCamera(rect, viewport, { room = 70, most = 1 } = {}) {
  const scale = Math.min(most, viewport.width / (rect.width + room * 2), viewport.height / (rect.height + room * 2));
  return {
    x: viewport.width / 2 - (rect.x + rect.width / 2) * scale,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}
