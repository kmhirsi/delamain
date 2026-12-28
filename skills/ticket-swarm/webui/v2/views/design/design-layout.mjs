export const WIDTH = { least: 200, per: 40, most: 440 };
const TALL = 0.6;
export const BUBBLE = 78;
const SHAPE = 0.625;

export const widthOf = (reach) => Math.min(WIDTH.most, WIDTH.least + WIDTH.per * reach);

export function reachOf(map) {
  const from = new Map(map.places.map((place) => [place.id, new Set()]));
  for (const edge of map.edges) {
    if (edge.from !== edge.to) {
      from.get(edge.to)?.add(edge.from);
    }
  }
  return new Map([...from].map(([id, set]) => [id, set.size]));
}

export function sizeOf(place, reach = 0) {
  const tall = place.size && place.size.height > place.size.width;
  const width = Math.round(widthOf(reach) * (tall ? TALL : 1));
  const shape = place.size ? place.size.height / place.size.width : SHAPE;
  return { width, height: Math.round(width * shape) + BUBBLE };
}
const RING = { first: 760, next: 600 };
const WIDE = 1.3;
const GAP = 8;
const BEND = { share: 0.16, most: 140 };

function weight(edges, a, b) {
  return [`${a}>${b}`, `${b}>${a}`].reduce((sum, key) => {
    const uses = edges.get(key)?.uses ?? [];
    const own = uses.filter((use) => !use.shell).length;
    return sum + own * 3 + (uses.length - own);
  }, 0);
}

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

function edgeOf(rect, point) {
  const dx = point.x - rect.x || 1e-6;
  const dy = point.y - rect.y || 1e-6;
  const t = Math.min((rect.width / 2 + GAP) / Math.abs(dx), (rect.height / 2 + GAP) / Math.abs(dy));
  return { x: rect.x + dx * t, y: rect.y + dy * t };
}

const round = (n) => Math.round(n * 10) / 10;

function lineOf(card, b, start, { cards, words = 0, labels = [] }) {
  const a = start ?? card;
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const bend = Math.min(BEND.most, length * BEND.share);
  const control = {
    x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend,
    y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend,
  };
  const from = start ? { x: start.x, y: start.y } : edgeOf(a, control);
  const to = edgeOf(b, control);
  return {
    d: `M${round(from.x)},${round(from.y)} Q${round(control.x)},${round(control.y)} ${round(to.x)},${round(to.y)}`,
    mid: labelAt([from, control, to], cards, { words, labels }),
  };
}

const LABEL = { half: 26, letter: 4.5, most: 130, top: 26, bottom: 6, room: 6 };
const LABEL_AT = [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86];
const OVER = { name: 20, label: 12, card: 1, away: 400 };

const pointAt = (from, control, to, t) => ({
  x: round((1 - t) ** 2 * from.x + 2 * t * (1 - t) * control.x + t ** 2 * to.x),
  y: round((1 - t) ** 2 * from.y + 2 * t * (1 - t) * control.y + t ** 2 * to.y),
});

const overlap = (a, b) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const sidesOf = ({ x, y, width, height }) => ({
  left: x - width / 2,
  right: x + width / 2,
  top: y - height / 2,
  bottom: y + height / 2,
});

const nameSides = (card) => {
  const sides = sidesOf(card);
  return { ...sides, top: sides.bottom - BUBBLE };
};

function labelSides(at, words) {
  const wide = Math.min(LABEL.most, LABEL.half + words * LABEL.letter) + LABEL.room;
  return { left: at.x - wide, right: at.x + wide, top: at.y - LABEL.top, bottom: at.y + LABEL.bottom };
}

function labelAt(curve, cards, { words, labels }) {
  const cost = (t) => {
    const own = labelSides(pointAt(...curve, t), words);
    const on = (sides, price) => overlap(own, sides) * price;
    return (
      Math.abs(t - 0.5) * OVER.away +
      cards.reduce((sum, card) => sum + on(sidesOf(card), OVER.card) + on(nameSides(card), OVER.name), 0) +
      labels.reduce((sum, one) => sum + on(one, OVER.label), 0)
    );
  };
  const costs = LABEL_AT.map(cost);
  const at = pointAt(...curve, LABEL_AT[costs.indexOf(Math.min(...costs))]);
  labels.push(labelSides(at, words));
  return at;
}

const OF_SHELL = new Set(['command', 'panel']);
const PART_OF = { session: 'plan', docs: 'health' };

export function groupsOf(map, parent = treeOf(map)) {
  const byId = new Map(map.places.map((place) => [place.id, place]));
  const groups = new Map();
  const of = (id) => {
    if (OF_SHELL.has(id)) {
      return 'shell';
    }
    const place = byId.get(id);
    if (PART_OF[id]) {
      return PART_OF[id];
    }
    if (place?.in) {
      return place.in === 'shell' ? 'shell' : of(place.in);
    }
    return place?.kind === 'view' || !parent.get(id) ? id : of(parent.get(id));
  };
  for (const place of map.places) {
    const id = of(place.id);
    const group = groups.get(id) ?? groups.set(id, { id, name: byId.get(id)?.name ?? 'Shell', ids: [] }).get(id);
    group.ids.push(place.id);
  }
  return groups;
}

const ROOM = { x: 56, y: 70, push: 0.5 };
const FORCE = { places: 5e5, ownGroup: 6e4, ways: 0.03, loose: 0.0012, pull: 0.05 };
export const STRIP = 2.4;
const ROUNDS = 900;
const MOST = 40;

function settle(places, edges, groups) {
  const all = [...places].map(([id, rect]) => ({ id, rect, fx: 0, fy: 0 }));
  const at = new Map(all.map((one) => [one.id, one]));
  const groupOf = new Map([...groups.values()].flatMap((group) => group.ids.map((id) => [id, group])));
  const springs = edges
    .filter((edge) => at.has(edge.from) && at.has(edge.to) && edge.from !== edge.to)
    .map((edge) => {
      const same = groupOf.get(edge.from) === groupOf.get(edge.to);
      const rest = (places.get(edge.from).width + places.get(edge.to).width) * (same ? 0.8 : 1.5);
      return { a: at.get(edge.from), b: at.get(edge.to), rest, k: edge.shell ? FORCE.loose : FORCE.ways };
    });
  const middles = new Map([...groups.values()].map((group) => [group, { x: 0, y: 0 }]));
  for (let pass = 0; pass < ROUNDS; pass++) {
    const cool = 1 - pass / ROUNDS;
    for (const one of all) {
      one.fx = 0;
      one.fy = 0;
    }
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        push(a, b, groupOf.get(a.id) === groupOf.get(b.id) ? FORCE.ownGroup : FORCE.places);
      }
    }
    for (const { a, b, rest, k } of springs) {
      const dx = b.rect.x - a.rect.x;
      const dy = b.rect.y - a.rect.y;
      const length = Math.hypot(dx, dy) || 1;
      const f = (length - rest) * k;
      a.fx += (dx / length) * f;
      a.fy += (dy / length) * f;
      b.fx -= (dx / length) * f;
      b.fy -= (dy / length) * f;
    }
    for (const [group, middle] of middles) {
      middle.x = group.ids.reduce((sum, id) => sum + places.get(id).x, 0) / group.ids.length;
      middle.y = group.ids.reduce((sum, id) => sum + places.get(id).y, 0) / group.ids.length;
      for (const id of group.ids) {
        at.get(id).fx += (middle.x - places.get(id).x) * FORCE.pull;
        at.get(id).fy += (middle.y - places.get(id).y) * FORCE.pull;
      }
    }
    apart(groups, at);
    const step = 0.12 + 0.5 * cool;
    for (const one of all) {
      one.rect.x += Math.max(-MOST, Math.min(MOST, one.fx)) * step;
      one.rect.y += Math.max(-MOST, Math.min(MOST, one.fy)) * step;
    }
  }
  for (const group of groups.values()) {
    if (group.ids.length > 3 && stripOf(group, at)) {
      pack(group, at);
    }
  }
  for (let pass = 0; pass < 200; pass++) {
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        separate(a.rect, b.rect);
      }
    }
    clear(groups, at);
  }
  for (const one of all) {
    one.rect.x = round(one.rect.x);
    one.rect.y = round(one.rect.y);
  }
}

function stripOf(group, at) {
  const rect = around(group, at, 0);
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width > height * STRIP) {
    return { axis: 'x' };
  }
  return height > width * STRIP ? { axis: 'y' } : null;
}

function pack(group, at) {
  const { axis } = stripOf(group, at);
  const ones = group.ids.map((id) => at.get(id).rect).toSorted((a, b) => a[axis] - b[axis]);
  const cell = {
    x: Math.max(...ones.map((r) => r.width)) + ROOM.x,
    y: Math.max(...ones.map((r) => r.height)) + ROOM.y,
  };
  const columns = Math.max(2, Math.round(Math.sqrt((ones.length * cell.y) / cell.x)));
  const middle = {
    x: ones.reduce((n, r) => n + r.x, 0) / ones.length,
    y: ones.reduce((n, r) => n + r.y, 0) / ones.length,
  };
  const rows = Math.ceil(ones.length / columns);
  for (const [i, rect] of ones.entries()) {
    rect.x = middle.x + ((i % columns) - (columns - 1) / 2) * cell.x;
    rect.y = middle.y + (Math.floor(i / columns) - (rows - 1) / 2) * cell.y;
  }
}

function push(a, b, force) {
  const dx = b.rect.x - a.rect.x;
  const dy = b.rect.y - a.rect.y;
  const over = {
    x: (a.rect.width + b.rect.width) / 2 + ROOM.x - Math.abs(dx),
    y: (a.rect.height + b.rect.height) / 2 + ROOM.y - Math.abs(dy),
  };
  if (over.x > 0 && over.y > 0) {
    const along = over.x < over.y ? 'x' : 'y';
    const f = over[along] * ROOM.push * Math.sign((along === 'x' ? dx : dy) || 1);
    a[along === 'x' ? 'fx' : 'fy'] -= f;
    b[along === 'x' ? 'fx' : 'fy'] += f;
  }
  const d2 = dx * dx + dy * dy + 1;
  const d = Math.sqrt(d2);
  a.fx -= (dx / d) * (force / d2);
  a.fy -= (dy / d) * (force / d2);
  b.fx += (dx / d) * (force / d2);
  b.fy += (dy / d) * (force / d2);
}

const GROUP = { room: 150, push: 0.5, gravity: 0.012 };

function around(group, at, room) {
  const rects = group.ids.map((id) => at.get(id).rect);
  return {
    left: Math.min(...rects.map((r) => r.x - r.width / 2)) - room,
    right: Math.max(...rects.map((r) => r.x + r.width / 2)) + room,
    top: Math.min(...rects.map((r) => r.y - r.height / 2)) - room,
    bottom: Math.max(...rects.map((r) => r.y + r.height / 2)) + room,
  };
}

function apart(groups, at) {
  const list = [...groups.values()];
  const rects = new Map(list.map((group) => [group, around(group, at, GROUP.room / 2)]));
  const move = (group, fx, fy) => {
    for (const id of group.ids) {
      at.get(id).fx += fx;
      at.get(id).fy += fy;
    }
  };
  for (const [i, a] of list.entries()) {
    const ra = rects.get(a);
    move(a, -((ra.left + ra.right) / 2) * GROUP.gravity, -((ra.top + ra.bottom) / 2) * GROUP.gravity);
    for (const b of list.slice(i + 1)) {
      const rb = rects.get(b);
      const dx = (rb.left + rb.right) / 2 - (ra.left + ra.right) / 2;
      const dy = (rb.top + rb.bottom) / 2 - (ra.top + ra.bottom) / 2;
      const ox = (ra.right - ra.left + (rb.right - rb.left)) / 2 - Math.abs(dx);
      const oy = (ra.bottom - ra.top + (rb.bottom - rb.top)) / 2 - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        const [fx, fy] = ox < oy ? [ox * Math.sign(dx || 1), 0] : [0, oy * Math.sign(dy || 1)];
        move(a, -fx * GROUP.push, -fy * GROUP.push);
        move(b, fx * GROUP.push, fy * GROUP.push);
      }
    }
  }
}

function clear(groups, at) {
  const list = [...groups.values()];
  const rects = new Map(list.map((group) => [group, around(group, at, GROUP.room / 2)]));
  for (const [i, a] of list.entries()) {
    for (const b of list.slice(i + 1)) {
      const ra = rects.get(a);
      const rb = rects.get(b);
      const dx = (rb.left + rb.right) / 2 - (ra.left + ra.right) / 2;
      const dy = (rb.top + rb.bottom) / 2 - (ra.top + ra.bottom) / 2;
      const ox = (ra.right - ra.left + (rb.right - rb.left)) / 2 - Math.abs(dx);
      const oy = (ra.bottom - ra.top + (rb.bottom - rb.top)) / 2 - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        const [axis, over, sign] = ox < oy ? ['x', ox, Math.sign(dx || 1)] : ['y', oy, Math.sign(dy || 1)];
        for (const id of a.ids) {
          at.get(id).rect[axis] -= (over / 2) * sign;
        }
        for (const id of b.ids) {
          at.get(id).rect[axis] += (over / 2) * sign;
        }
        rects.set(a, around(a, at, GROUP.room / 2));
        rects.set(b, around(b, at, GROUP.room / 2));
      }
    }
  }
}

function separate(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ox = (a.width + b.width) / 2 + GAP * 2 - Math.abs(dx);
  const oy = (a.height + b.height) / 2 + GAP * 2 - Math.abs(dy);
  if (ox > 0 && oy > 0) {
    const [axis, over, sign] = ox < oy ? ['x', ox, Math.sign(dx || 1)] : ['y', oy, Math.sign(dy || 1)];
    a[axis] -= (over / 2) * sign;
    b[axis] += (over / 2) * sign;
  }
}

const SKIN = { room: 60, points: 12 };

const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function half(list) {
  const out = [];
  for (const point of list) {
    while (out.length > 1 && turn(out.at(-2), out.at(-1), point) <= 0) {
      out.pop();
    }
    out.push(point);
  }
  return out.slice(0, -1);
}

function hullOf(points) {
  const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  return [...half(sorted), ...half(sorted.toReversed())];
}

function shapesOf(places, groups) {
  return new Map(
    [...groups].map(([id, group]) => {
      const rects = group.ids.map((one) => places.get(one));
      const corners = rects.flatMap((r) =>
        [-1, 1].flatMap((sx) => [-1, 1].map((sy) => [r.x + (sx * r.width) / 2, r.y + (sy * r.height) / 2])),
      );
      const hull = hullOf(
        corners.flatMap(([x, y]) =>
          Array.from({ length: SKIN.points }, (_, k) => [
            x + Math.cos((k / SKIN.points) * Math.PI * 2) * SKIN.room,
            y + Math.sin((k / SKIN.points) * Math.PI * 2) * SKIN.room,
          ]),
        ),
      );
      const mid = (a, b) => `${round((a[0] + b[0]) / 2)},${round((a[1] + b[1]) / 2)}`;
      const d = `M${mid(hull.at(-1), hull[0])}${hull.map((p, k) => `Q${round(p[0])},${round(p[1])} ${mid(p, hull[(k + 1) % hull.length])}`).join('')}Z`;
      const label = {
        x: round(rects.reduce((sum, r) => sum + r.x, 0) / rects.length),
        y: round(Math.min(...hull.map((p) => p[1])) + 26),
      };
      return [id, { ...group, d, label }];
    }),
  );
}

function layoutReal(map) {
  const parent = treeOf(map);
  const reach = reachOf(map);
  const size = new Map(map.places.map((place) => [place.id, sizeOf(place, reach.get(place.id))]));
  const kids = (id) => [...parent].filter(([, p]) => p === id).map(([kid]) => kid);
  const leaves = (id) =>
    Math.max(
      1,
      kids(id).reduce((n, kid) => n + leaves(kid), 0),
    );
  const places = new Map();
  const spread = (id, from, to, depth) => {
    const far = depth === 0 ? 0 : RING.first + (depth - 1) * RING.next;
    const angle = (from + to) / 2;
    places.set(id, {
      x: round(Math.cos(angle) * far * WIDE),
      y: round(Math.sin(angle) * far),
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
    spread(root, -Math.PI / 2, (Math.PI * 3) / 2, 0);
  }
  const groups = groupsOf(map, parent);
  settle(places, map.edges, groups);
  return { places, groups };
}

const AROUND = { turns: 16, rings: 80, step: 40, x: 190, y: 110 };

function anchorOf(id, map, placed) {
  const above = id.split('/').slice(0, -1).join('/');
  const ends = map.edges.flatMap(({ from, to }) => (to === id ? [from] : from === id ? [to] : []));
  return [above, ...ends].find((one) => placed.has(one)) ?? null;
}

function freeSpot(size, near, taken) {
  const free = (rect) =>
    taken.every(
      (one) =>
        Math.abs(one.x - rect.x) >= (one.width + rect.width) / 2 + ROOM.x ||
        Math.abs(one.y - rect.y) >= (one.height + rect.height) / 2 + ROOM.y,
    );
  const far = { x: (near.width + size.width) / 2 + AROUND.x, y: (near.height + size.height) / 2 + AROUND.y };
  for (let ring = 0; ring < AROUND.rings; ring++) {
    for (let k = 0; k < AROUND.turns; k++) {
      const angle = (k / AROUND.turns) * Math.PI * 2;
      const rect = {
        x: round(near.x + Math.cos(angle) * (far.x + ring * AROUND.step)),
        y: round(near.y + Math.sin(angle) * (far.y + ring * AROUND.step)),
        ...size,
      };
      if (free(rect)) {
        return rect;
      }
    }
  }
  return { x: near.x, y: Math.max(...taken.map((one) => one.y + one.height)) + size.height, ...size };
}

function addGhosts({ places, groups }, map, ghosts) {
  const reach = reachOf(map);
  const left = [...ghosts];
  while (left.length > 0) {
    const at = Math.max(
      0,
      left.findIndex(({ id }) => anchorOf(id, map, places) !== null),
    );
    const [ghost] = left.splice(at, 1);
    const anchor = anchorOf(ghost.id, map, places);
    const group = [...groups.values()].find(({ ids }) => ids.includes(anchor));
    const others = [...groups.values()]
      .filter((one) => one !== group)
      .map(({ ids }) => {
        const { x, y, width, height } = rectOf({ places }, ids);
        return { x: x + width / 2, y: y + height / 2, width, height };
      });
    const near = places.get(anchor) ?? places.values().next().value;
    places.set(ghost.id, freeSpot(sizeOf(ghost, reach.get(ghost.id)), near, [...places.values(), ...others]));
    if (group) {
      group.ids.push(ghost.id);
    } else {
      groups.set(ghost.id, { id: ghost.id, name: ghost.name, ids: [ghost.id] });
    }
  }
}

export function layoutMap(map) {
  const ghosts = map.places.filter((one) => one.ghost);
  const real = map.places.filter((one) => !one.ghost);
  const base =
    ghosts.length < map.places.length ? { ...map, places: real, edges: map.edges.filter((edge) => !edge.ghost) } : map;
  const { places, groups } = layoutReal(base);
  if (base !== map) {
    addGhosts({ places, groups }, map, ghosts);
  }
  const layout = { places, edges: new Map(), groups: shapesOf(places, groups) };
  const labels = [];
  for (const edge of map.edges) {
    const spot = map.places.find((place) => place.id === edge.from)?.spots?.find((one) => one.way === edge.key);
    layout.edges.set(edge.key, lineFrom(layout, edge, spot?.box ?? null, labels));
  }
  return layout;
}

export function boxRect(rect, box) {
  const high = rect.height - BUBBLE;
  return {
    x: round(rect.x - rect.width / 2 + (box.x + box.w / 2) * rect.width),
    y: round(rect.y - rect.height / 2 + (box.y + box.h / 2) * high),
    width: box.w * rect.width,
    height: box.h * high,
  };
}

const lettersOf = (edge) => Math.max(0, ...(edge.uses ?? []).map((use) => use.label?.length ?? 0));

export function lineFrom(layout, edge, box, labels = []) {
  const from = layout.places.get(edge.from);
  return lineOf(from, layout.places.get(edge.to), box ? boxRect(from, box) : undefined, {
    cards: [...layout.places.values()],
    words: lettersOf(edge),
    labels,
  });
}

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

export function frameCamera(rect, viewport, { room = 70, most = 1 } = {}) {
  const scale = Math.min(most, viewport.width / (rect.width + room * 2), viewport.height / (rect.height + room * 2));
  return {
    x: viewport.width / 2 - (rect.x + rect.width / 2) * scale,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}
