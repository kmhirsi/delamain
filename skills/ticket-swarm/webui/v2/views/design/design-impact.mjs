// The changes of a plan on the map of the journeys (SPEC 5.12): the Story lens draws the Design map with the places
// and ways that the plan adds, changes or removes marked on it. A new place is a ghost card that the layout places
// as it places any other, and a new way is a line to it.

/** The changes of a place, and of a way. */
export const PLACE = ['new', 'extend', 'modify', 'remove'];
export const WAY = ['new', 'remove'];

const keyOf = (way) => `${way.from}>${way.to}`;

/**
 * The map with the changes of `impact` on it.
 * @param {{ places: object[], edges: object[] }} map a variant of the journeys map
 * @param {{ places?: { id: string, change: string, note?: string, name?: string }[],
 *   ways?: { from: string, to: string, change: string, label?: string }[],
 *   screens?: { id: string, place: string, ok?: boolean }[] }} impact
 * @returns {{ map: object, marks: { places: Map<string, { change: string, note: string }>,
 *   ways: Map<string, { change: string, label: string }>, screens: Map<string, string[]> }, outside: object[] }}
 *   `map` holds a ghost place per new place and an edge per new way; `outside`, what could not be put on it: a change
 *   to a place the map does not have, a new place it has already, or a way with an end that is on neither
 */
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
      // A new way that the map has already: a new control on it, drawn as an added way.
      marks.ways.set(key, mark);
    } else if (!marks.ways.has(key)) {
      added.push({ key, from: way.from, to: way.to, uses: [], shell: false, ghost: true });
      marks.ways.set(key, mark);
    }
  }
  // The screens of the plan, on the places they show; a screen at a place on neither is the UI lens's to say.
  for (const one of impact.screens ?? []) {
    if (one.place && ids.has(one.place) && one.ok !== false) {
      marks.screens.set(one.place, [...(marks.screens.get(one.place) ?? []), one.id]);
    }
  }
  return { map: { ...map, places: [...map.places, ...ghosts], edges: [...map.edges, ...added] }, marks, outside };
}

/** The ids of the places that `marks` change, with the ends of the ways it changes: what Fit shows. */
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
