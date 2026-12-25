export const PLACE = ['new', 'extend', 'modify', 'remove'];
export const WAY = ['new', 'remove'];

const keyOf = (way) => `${way.from}>${way.to}`;

export function overlaidMap(map, impact) {
  const known = new Set(map.places.map((one) => one.id));
  const marks = { places: new Map(), ways: new Map(), screens: new Map() };
  const outside = [];
  const ghosts = [];
  for (const one of impact.places ?? []) {
    if (!PLACE.includes(one.change)) {
      outside.push({ ...one, why: `unknown change ${one.change}` });
    } else if (one.change === 'new' ? known.has(one.id) : !known.has(one.id)) {
      outside.push({ ...one, why: one.change === 'new' ? 'the map has it already' : 'not on the map' });
    } else {
      marks.places.set(one.id, { change: one.change, note: one.note ?? '' });
      if (one.change === 'new') {
        ghosts.push({
          id: one.id,
          name: one.name ?? one.id,
          kind: 'view',
          shot: null,
          features: [],
          actions: [],
          spots: [],
          gaps: [],
          ghost: true,
        });
      }
    }
  }
  const ids = new Set([...known, ...ghosts.map((one) => one.id)]);
  const edges = new Map(map.edges.map((edge) => [edge.key, edge]));
  const added = [];
  for (const way of impact.ways ?? []) {
    const key = keyOf(way);
    const mark = { change: way.change, label: way.label ?? '' };
    if (!WAY.includes(way.change)) {
      outside.push({ ...way, why: `unknown change ${way.change}` });
    } else if (!ids.has(way.from) || !ids.has(way.to)) {
      outside.push({ ...way, why: 'an end is not on the map' });
    } else if (way.change === 'remove') {
      if (edges.has(key)) {
        marks.ways.set(key, mark);
      } else {
        outside.push({ ...way, why: 'the map has no such way' });
      }
    } else if (edges.has(key)) {
      marks.ways.set(key, mark);
    } else if (!marks.ways.has(key)) {
      added.push({ key, from: way.from, to: way.to, uses: [], shell: false, ghost: true });
      marks.ways.set(key, mark);
    }
  }
  for (const one of impact.screens ?? []) {
    if (one.place && ids.has(one.place) && one.ok !== false) {
      marks.screens.set(one.place, [...(marks.screens.get(one.place) ?? []), one.id]);
    }
  }
  return { map: { ...map, places: [...map.places, ...ghosts], edges: [...map.edges, ...added] }, marks, outside };
}

export function markedIds(map, marks) {
  const ids = new Set([...marks.places.keys(), ...(marks.screens?.keys() ?? [])]);
  for (const key of marks.ways.keys()) {
    const edge = map.edges.find((one) => one.key === key);
    if (edge) {
      ids.add(edge.from);
      ids.add(edge.to);
    }
  }
  return [...ids];
}
