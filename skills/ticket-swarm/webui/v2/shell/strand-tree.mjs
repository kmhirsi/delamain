export const seat = (own) => ({ kind: 'seat', id: own.id ?? own.role, state: 'todo', ...own });
export const open = (id, onAdd) => ({ kind: 'open', id: `open:${id}`, onAdd });

const kidsOf = (kind, kids) =>
  kids
    .flat()
    .filter(Boolean)
    .flatMap((kid) => (kid.kind === kind ? kid.kids : [kid]));

const group =
  (kind) =>
  (...kids) => {
    const all = kidsOf(kind, kids);
    return all.length === 1 && all[0].kind !== 'open' ? all[0] : { kind, kids: all };
  };

export const seq = group('seq');
export const par = group('par');

export function seatsOf(node) {
  if (node.kids) {
    return node.kids.flatMap(seatsOf);
  }
  return node.kind === 'seat' ? [node] : [];
}

export const LEVELS = {
  l: [
    { orb: 84, dot: 44, words: 3, line: 19, gap: 76, v: 26 },
    { orb: 66, dot: 38, words: 3, line: 18, gap: 54, v: 18 },
    { orb: 50, dot: 30, words: 2, line: 17, gap: 40, v: 14 },
    { orb: 38, dot: 24, words: 1, line: 16, gap: 28, v: 12 },
    { orb: 28, dot: 20, words: 0, line: 16, gap: 18, v: 10 },
    { orb: 22, dot: 10, words: 0, line: 15, gap: 8, v: 6 },
  ],
  m: [
    { orb: 34, dot: 21, words: 2, line: 14, gap: 12, v: 10 },
    { orb: 30, dot: 20, words: 1, line: 14, gap: 8, v: 8 },
    { orb: 26, dot: 12, words: 1, line: 14, gap: 12, v: 6, focus: true, crowd: 4 },
    { orb: 24, dot: 9, words: 0, line: 0, gap: 7, v: 5, focus: true, crowd: 4 },
  ],
  s: [
    { orb: 22, dot: 5, words: 0, line: 0, gap: 14, v: 0, focus: true, crowd: 2, bead: 5, lane: 38 },
    { orb: 20, dot: 5, words: 0, line: 0, gap: 7, v: 0, focus: true, crowd: 2, bead: 5, lane: 38 },
    { orb: 20, dot: 5, words: 0, line: 0, gap: 3, v: 0, focus: true, crowd: 1, bead: 4, lane: 30 },
  ],
};

export const ROPE = {
  l: { r: 5.1, dot: 1.85, gap: 6.2, twist: 0.072, taper: 34, most: 190 },
  m: { r: 2.3, dot: 1.1, gap: 3.9, twist: 0.13, taper: 13, most: 60 },
  s: { r: 1.45, dot: 0.95, gap: 3.4, twist: 0.17, taper: 7, most: 70 },
};

const BEAD = 7;
const TALLEST_M = 236;
const EDGE = {
  l: { plain: 30, back: 62, foot: 46, next: 26 },
  m: { plain: 7, back: 16, foot: 20, next: 18 },
  s: { plain: 4, back: 4, foot: 0, next: 0 },
};

export const isLit = (own) => own.state === 'now';
const lanesOf = (own) => own.lanes ?? 1;
const crowded = (own, level) => Boolean(level.focus) && lanesOf(own) > level.crowd;
const quiet = (own, level) => Boolean(level.focus) && !isLit(own);

function countLanes(node, lanes = 1) {
  if (!node.kids) {
    node.lanes = lanes;
    return;
  }
  const wide = node.kind === 'par' ? Math.max(lanes, node.kids.length) : lanes;
  for (const kid of node.kids) {
    countLanes(kid, wide);
  }
}

export function faceOf(own, level) {
  if (own.ghost) {
    return { type: 'ghost', d: Math.min(30, level.orb * 0.62) };
  }
  if (quiet(own, level) || crowded(own, level)) {
    return { type: 'bead', d: level.bead ?? BEAD };
  }
  if (own.dot) {
    return level.dot < 14 ? { type: 'bead', d: BEAD + 2 } : { type: 'dot', d: level.dot };
  }
  return { type: 'orb', d: level.orb };
}

export function wordsOf(own, level) {
  if (own.ghost || crowded(own, level) || quiet(own, level)) {
    return 0;
  }
  const least = level.line && isLit(own) && lanesOf(own) < 3 ? 1 : 0;
  const lines = 1 + (own.subs?.length ? 1 : 0) + (own.tokens?.length ? 1 : 0);
  return Math.min(Math.max(level.words, least), lines);
}

const wideEnd = (node) => node.kind === 'par' || (node.kind === 'seq' && wideEnd(node.kids.at(-1)));
const wideStart = (node) => node.kind === 'par' || (node.kind === 'seq' && wideStart(node.kids[0]));
const firstId = (node) => (node.kids ? firstId(node.kids[0]) : node.id);
const lastId = (node) => (node.kids ? lastId(node.kids.at(-1)) : node.id);
const knotOf = (a, b) => `knot:${lastId(a)}:${firstId(b)}`;
const sum = (list) => list.reduce((a, b) => a + b, 0);

const gapOf = (a, b, level) => level.gap + Math.min(level.gap * 3, ((a.half ?? 0) + (b.half ?? 0)) * 0.42);

function seatBox(node, level) {
  const face = faceOf(node, level);
  if (level.lane) {
    const half = node.lanes > 1 ? Math.min(9.5, level.lane / node.lanes / 2) : face.d / 2;
    return { w: face.d, up: half, down: half };
  }
  const lines = wordsOf(node, level);
  const name = lines > 0 ? node.name.length * (level.line * 0.43) + 6 : 0;
  return { w: Math.max(face.d, name), up: face.d / 2 + lines * level.line, down: face.d / 2 };
}

function boxOf(node, level) {
  if (node.kind === 'open') {
    return { w: 26, up: 14, down: 14 };
  }
  if (node.kind === 'seat') {
    return seatBox(node, level);
  }
  const own = node.kids.map((kid) => boxOf(kid, level));
  if (node.kind === 'seq') {
    const gaps = own.slice(1).map((next, i) => gapOf(own[i], next, level));
    return {
      w: sum(own.map((b) => b.w)) + sum(gaps),
      up: Math.max(...own.map((b) => b.up)),
      down: Math.max(...own.map((b) => b.down)),
      own,
      gaps,
    };
  }
  const axes = [0];
  own.slice(1).forEach((next, i) => axes.push(axes[i] + own[i].down + level.v + next.up));
  const half = axes.at(-1) / 2;
  return {
    w: Math.max(...own.map((b) => b.w)),
    up: half + own[0].up,
    down: half + own.at(-1).down,
    own,
    axes: axes.map((a) => a - half),
    half,
  };
}

function put(node, box, at) {
  const { x, y, level, pos, extra } = at;
  if (!node.kids) {
    pos.set(node.id, { x: x + box.w / 2, y });
    return;
  }
  if (node.kind === 'par') {
    node.kids.forEach((kid, i) =>
      put(kid, box.own[i], { ...at, x: x + (box.w - box.own[i].w) / 2, y: y + box.axes[i], extra: 0 }),
    );
    return;
  }
  let left = x;
  node.kids.forEach((kid, i) => {
    put(kid, box.own[i], { ...at, x: left, extra: 0 });
    left += box.own[i].w;
    const next = node.kids[i + 1];
    if (next) {
      const gap = box.gaps[i] + extra * (box.gaps[i] / level.gap);
      if (wideEnd(kid) && wideStart(next)) {
        pos.set(knotOf(kid, next), { x: left + gap / 2, y });
      }
      left += gap;
    }
  });
}

function leadOf(line, level, size) {
  if (!wideStart(line)) {
    return level.gap * 0.7;
  }
  const half = boxOf(line.kids[0], level).half ?? 0;
  return level.gap * (size === 'l' ? 1 : 1.3) + Math.min(level.gap * 2.5, half * 0.7);
}

export function layout(tree, { size, w, h = Infinity, backs = 0 }) {
  const line = tree.kind === 'seq' ? tree : { kind: 'seq', kids: [tree] };
  countLanes(line);
  const edge = EDGE[size];
  const pad = backs > 0 ? edge.back : edge.plain;
  const foot = backs > 0 ? edge.foot + (backs - 1) * edge.next : 0;
  const bounded = Number.isFinite(h);
  const most = Math.min(h, size === 'm' ? TALLEST_M : Infinity);
  const tries = LEVELS[size].map((level) => ({ level, box: boxOf(line, level), lead: leadOf(line, level, size) }));
  const fits = ({ box, lead }) => box.w + lead + pad * 2 <= w && box.up + box.down + foot <= most;
  const { level, box, lead } = tries.find(fits) ?? tries.at(-1);
  const gaps = sum(box.gaps.map((g) => g / level.gap));
  const spare = w - box.w - lead - pad * 2;
  const extra = gaps > 0 ? Math.min(spare / (gaps + 0.6), ROPE[size].most - level.gap) : 0;
  const start = lead + Math.max(0, extra * 0.6);
  const x = (w - (box.w + extra * gaps + start)) / 2;
  const tall = box.up + box.down;
  const y = (bounded ? Math.max(0, (h - tall - foot) / 2) : 3) + box.up;
  const pos = new Map([['start', { x, y }]]);
  put(line, box, { x: x + start, y, level, pos, extra });
  const squeeze = bounded ? Math.min(1, (h - foot - 8) / Math.max(1, tall)) : 1;
  if (squeeze < 1) {
    for (const p of pos.values()) {
      p.y = 4 + (box.up + p.y - y) * squeeze;
    }
  }
  return {
    pos,
    level,
    line,
    low: squeeze < 1 ? 4 + tall * squeeze : y + box.down,
    tall: bounded ? h : tall + foot + 6,
  };
}

function need(node) {
  if (!node.kids) {
    return node.ghost || node.kind === 'open' ? 1 : 2;
  }
  const own = node.kids.map(need);
  return node.kind === 'par' ? sum(own) : Math.max(...own);
}

function interleave(lists) {
  const longest = Math.max(...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, i) =>
    lists.filter((list) => i < list.length).map((list) => list[i]),
  ).flat();
}

function shareOut(rope, kids) {
  const want = kids.map(need);
  const total = sum(want);
  let from = 0;
  let given = 0;
  return kids.map((_, i) => {
    given += want[i];
    const to = i === kids.length - 1 ? rope.length : Math.max(from + 1, Math.round((given / total) * rope.length));
    const own = rope.slice(from, to);
    from = to;
    return own;
  });
}

function tripsOf(line, count) {
  const trips = Array.from({ length: count }, (_, slot) => [{ id: 'start', knot: true, slot, of: count }]);
  const pass = (rope, stop) => rope.forEach((t, slot) => trips[t].push({ ...stop, slot, of: rope.length }));
  const walk = (node, rope) => {
    if (node.kind === 'seat') {
      pass(rope, { id: node.id, seat: node });
      return rope;
    }
    if (node.kind === 'open') {
      pass(rope, { id: node.id, knot: true, wide: true });
      return rope;
    }
    if (node.kind === 'par') {
      return interleave(shareOut(rope, node.kids).map((own, i) => walk(node.kids[i], own)));
    }
    let own = rope;
    node.kids.forEach((kid, i) => {
      const before = node.kids[i - 1];
      if (before && wideEnd(before) && wideStart(kid)) {
        pass(own, { id: knotOf(before, kid), knot: true });
      }
      own = walk(kid, own);
    });
    return own;
  };
  walk(
    line,
    Array.from({ length: count }, (_, i) => i),
  );
  return trips;
}

export function threadsOf(line) {
  const count = Math.max(6, need(line));
  const trips = tripsOf(line, count);
  const maker = trips.map((stops) => stops.find((stop) => stop.seat && !stop.seat.dot)?.seat ?? null);
  const makers = [...new Set(maker)];
  const legs = new Map();
  trips.forEach((stops, t) => {
    stops.slice(1).forEach((to, i) => {
      const from = stops[i];
      const key = `${from.id}>${to.id}`;
      const leg = legs.get(key) ?? { from, to, own: [] };
      legs.set(key, leg);
      leg.own.push({
        before: stops.slice(0, i + 1).findLast((stop) => stop.seat)?.seat ?? null,
        after: stops.slice(i + 1).find((stop) => stop.seat)?.seat ?? null,
        from,
        to,
        part: [from.knot && from.id !== 'start' ? 0.5 : 0, to.knot ? 0.5 : 1],
        maker: maker[t],
        shade: makers.indexOf(maker[t]),
      });
    });
  });
  return { legs: [...legs.values()], count };
}
