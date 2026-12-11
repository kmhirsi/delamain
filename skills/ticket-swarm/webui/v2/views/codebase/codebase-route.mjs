// A line between two points of the world of the Codebase view (SPEC 5.10) in flat and upright segments that runs through
// no part but those its ends are in: a leg of a story path. A shortest path (A*) on the grid of the part edges.

/** What one corner costs, in world units of length: a longer line with fewer corners reads better. */
const TURN = 60;
const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const holds = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

const crossesInto = (r, a, b) =>
  Math.max(a.x, b.x) > r.x &&
  Math.min(a.x, b.x) < r.x + r.width &&
  Math.max(a.y, b.y) > r.y &&
  Math.min(a.y, b.y) < r.y + r.height;

/** Adds `item` to the binary heap `heap`, smallest `rank` first. */
function push(heap, item) {
  let at = heap.push(item) - 1;
  while (at > 0) {
    const up = Math.floor((at - 1) / 2);
    if (heap[up].rank <= item.rank) {
      break;
    }
    heap[at] = heap[up];
    at = up;
  }
  heap[at] = item;
}

/** Takes the smallest item of the heap. */
function pop(heap) {
  const [first] = heap;
  const last = heap.pop();
  let at = 0;
  while (heap.length > 0) {
    let child = 2 * at + 1;
    if (child + 1 < heap.length && heap[child + 1].rank < heap[child].rank) {
      child += 1;
    }
    if (child >= heap.length || heap[child].rank >= last.rank) {
      heap[at] = last;
      break;
    }
    heap[at] = heap[child];
    at = child;
  }
  return first;
}

/** The lines of the grid along one axis: those of the two ends, and `gap` off each edge of each rect. */
function linesOf(rects, ends, gap, [key, size]) {
  const edges = rects.flatMap((r) => [r[key] - gap, r[key] + r[size] + gap]);
  return [...new Set([...ends.map((end) => end[key]), ...edges])].toSorted((a, b) => a - b);
}

/** The points of a line without those in the middle of a straight run. */
const straightened = (points) =>
  points.filter((p, at) => {
    const [a, b] = [points[at - 1], points[at + 1]];
    return !a || !b || !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });

/**
 * The corners of the line from `from` to `to`. It keeps `gap` off the parts where it can, and goes through a rect only
 * when one of its ends is in it.
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {Array<{ x: number, y: number, width: number, height: number }>} rects
 * @param {number} gap
 * @returns {Array<{ x: number, y: number }>}
 */
export function routeBetween(from, to, rects, gap) {
  const walls = rects.filter((r) => !holds(r, from) && !holds(r, to));
  const xs = linesOf(rects, [from, to], gap, ['x', 'width']);
  const ys = linesOf(rects, [from, to], gap, ['y', 'height']);
  const goal = [xs.indexOf(to.x), ys.indexOf(to.y)];
  const left = (i, j) => Math.abs(xs[i] - to.x) + Math.abs(ys[j] - to.y);
  const keyOf = (i, j, dir) => (j * xs.length + i) * STEPS.length + dir;
  const start = { i: xs.indexOf(from.x), j: ys.indexOf(from.y), dir: -1, cost: 0, rank: 0, back: null };
  const best = new Map();
  const heap = [start];
  while (heap.length > 0) {
    const here = pop(heap);
    if (here.i === goal[0] && here.j === goal[1]) {
      const points = [];
      for (let at = here; at; at = at.back) {
        points.unshift({ x: xs[at.i], y: ys[at.j] });
      }
      return straightened(points);
    }
    for (const [dir, [di, dj]] of STEPS.entries()) {
      const [i, j] = [here.i + di, here.j + dj];
      if (i < 0 || j < 0 || i >= xs.length || j >= ys.length) {
        continue;
      }
      const [a, b] = [
        { x: xs[here.i], y: ys[here.j] },
        { x: xs[i], y: ys[j] },
      ];
      const turn = here.dir >= 0 && here.dir !== dir ? TURN : 0;
      const cost = here.cost + Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + turn;
      const key = keyOf(i, j, dir);
      if (cost >= (best.get(key) ?? Infinity) || walls.some((r) => crossesInto(r, a, b))) {
        continue;
      }
      best.set(key, cost);
      push(heap, { i, j, dir, cost, rank: cost + left(i, j), back: here });
    }
  }
  return [from, { x: to.x, y: from.y }, to];
}
