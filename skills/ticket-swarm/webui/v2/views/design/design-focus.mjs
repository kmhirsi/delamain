// What the Design view shows for a route: nothing singled out (`#design`), one place (`#design?place=<id>`), or
// one story at one of its steps (`#design/<story>?step=<step>`). `shell=off` leaves the ways and the controls of
// the shell out; `spots=on` draws the box of each control over the shots. `target=<id>` and `scheme=<name>` pick
// the variant of the app the map is of: where a person uses it, and in which colours. `load=<name>` picks the load
// of the app whose speed is on the map (`design-perf.mjs`).
// Pure: no DOM.

/**
 * @typedef {{ story: string | null, step: number, place: string | null, shell: boolean, spots: boolean,
 *   target: string | null, scheme: string | null, load: string | null }} Focus
 *   `step` is the index of the step of the story; 0 with no story. `target`, `scheme` and `load` are null for the
 *   first.
 */

/**
 * The focus of `route` on `map`. A story or a place the map does not have is none; a step it does not have is the
 * first.
 * @param {{ arg: string | null, query: Record<string, string> }} route
 * @returns {Focus}
 */
export function focusOf(route, map) {
  const story = map.stories.find((one) => one.id === route.arg) ?? null;
  const step = story
    ? Math.max(
        0,
        story.steps.findIndex((one) => one.id === route.query.step),
      )
    : 0;
  const place = !story && map.places.some((one) => one.id === route.query.place) ? route.query.place : null;
  return {
    story: story?.id ?? null,
    step,
    place,
    shell: route.query.shell !== 'off',
    spots: route.query.spots === 'on',
    target: route.query.target ?? null,
    scheme: route.query.scheme ?? null,
    load: route.query.load ?? null,
  };
}

/**
 * The variant of `data` (`{ kinds, schemes, maps }`) that `query` asks for: the target and the scheme it names,
 * or the first of each. A variant with no map falls back to the first that has one; null with no map at all.
 * @param {Record<string, string>} query
 * @returns {{ key: string, target: string, scheme: string } | null}
 */
export function variantOf(query, data) {
  const targets = data.kinds.filter((kind) => kind.target).map((kind) => kind.id);
  const all = targets.flatMap((target) =>
    data.schemes.map((scheme) => ({ key: `${target}-${scheme}`, target, scheme })),
  );
  const target = targets.includes(query.target) ? query.target : targets[0];
  const scheme = data.schemes.includes(query.scheme) ? query.scheme : data.schemes[0];
  const asked = all.find((one) => one.target === target && one.scheme === scheme);
  return [asked, ...all].find((one) => one && data.maps[one.key]) ?? null;
}

/** The hash of `focus` on `map`. The first step of a story needs no name. */
export function hashOf(focus, map) {
  const story = map.stories.find((one) => one.id === focus.story);
  const query = new URLSearchParams();
  if (story && focus.step > 0 && story.steps[focus.step]) {
    query.set('step', story.steps[focus.step].id);
  }
  if (!story && focus.place) {
    query.set('place', focus.place);
  }
  if (!focus.shell) {
    query.set('shell', 'off');
  }
  if (focus.spots) {
    query.set('spots', 'on');
  }
  for (const name of ['target', 'scheme', 'load']) {
    if (focus[name]) {
      query.set(name, focus[name]);
    }
  }
  const search = query.toString();
  return `#design${story ? `/${encodeURIComponent(story.id)}` : ''}${search ? `?${search}` : ''}`;
}

/**
 * The hash a step out of `route`: the whole app from a story or a place; null when nothing is singled out.
 * @param {{ arg: string | null, query: Record<string, string> }} route
 */
export function stepOut(route) {
  if (!route.arg && !route.query.place) {
    return null;
  }
  const query = new URLSearchParams();
  for (const [name, value] of [
    ['shell', 'off'],
    ['spots', 'on'],
    ['target', route.query.target],
    ['scheme', route.query.scheme],
    ['load', route.query.load],
  ]) {
    if (value && route.query[name] === value) {
      query.set(name, value);
    }
  }
  return query.size > 0 ? `#design?${query}` : '#design';
}

/** The hash of the step `by` steps after that of `focus` (-1: the one before); null with no story or no such step. */
export function stepHash(focus, map, by) {
  const story = map.stories.find((one) => one.id === focus.story);
  const step = focus.step + by;
  return story && step >= 0 && step < story.steps.length ? hashOf({ ...focus, step }, map) : null;
}

/**
 * The hash a click on `spot` of the place `id` goes to: what its control does, on the map. In a story that takes
 * its way, the step that takes it. Else the place it leads to, singled out; a spot that stays singles out its own.
 * @param {Focus} focus
 * @param {{ to: string | null, way: string | null }} spot
 */
export function spotHash(focus, map, id, spot) {
  const story = map.stories.find((one) => one.id === focus.story);
  const step = story && spot.way ? story.steps.findIndex((one) => one.hops.includes(spot.way)) : -1;
  if (step !== -1) {
    return hashOf({ ...focus, step }, map);
  }
  return hashOf({ ...focus, story: null, step: 0, place: spot.to ?? id }, map);
}

const endsOf = (map, keys) =>
  keys.flatMap((key) => {
    const edge = map.edges.find((one) => one.key === key);
    return edge ? [edge.from, edge.to] : [];
  });

/** The places of the whole path of `story`: where each step ends, and both ends of each way it took. */
export function pathPlaces(story, map) {
  return [...new Set(story.steps.flatMap((step) => [step.place, ...endsOf(map, step.hops)]))];
}

/** The places of one step of `story`: where it ends, and both ends of each way it took. */
export function stepPlaces(story, index, map) {
  const step = story.steps[index];
  return [...new Set([step.place, ...endsOf(map, step.hops)])];
}

/** The category of a way: the one most of its uses are of a story of. */
export function categoryOf(edge, map) {
  const counts = new Map();
  for (const use of edge.uses) {
    const category = map.stories.find((story) => story.id === use.story)?.category;
    if (category) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * Where the way `edge` starts for `focus`, when it is no control of the usual shot of its place: the way the next
 * step of the story takes starts at what that step presses, on the shot of the step the story is at. Null else.
 * @param {Focus} focus
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function startOf(edge, map, focus) {
  const steps = map.stories.find((one) => one.id === focus.story)?.steps ?? [];
  const next = steps[focus.step + 1];
  return next?.trigger && next.hops[0] === edge.key && steps[focus.step].place === edge.from ? next.trigger : null;
}

/**
 * How `story` goes on the target of its map: how many of its steps were walked, how many the target has none of,
 * and how many it should have and were not walked (one failed, and those after it were not reached).
 * @returns {{ steps: number, walked: number, none: number, broken: number }}
 */
export function walkOf(story) {
  const count = (...states) => story.steps.filter((step) => states.includes(step.state ?? 'walked')).length;
  return {
    steps: story.steps.length,
    walked: count('walked'),
    none: count('none'),
    broken: count('failed', 'unreached'),
  };
}

/** The words of a way with no story singled out: those of its first use, and how many others it has. */
export function wordsOf(edge) {
  const labels = [...new Set(edge.uses.filter((use) => use.shell === edge.shell).map((use) => use.label))];
  return labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : (labels[0] ?? '');
}

const add = (list, key, value) => list.set(key, [...(list.get(key) ?? []), value]);

/**
 * What is lit for `focus`. With nothing singled out, nothing is lit and nothing dims.
 * - a story: its places and its ways. `numbers` gives the steps that end in each place, `marks` the steps that took
 *   each way, `words` the words of the story on each way, `live` the ways of the step it is at, `at` its place.
 * - a place: the place, its ways in and out (those of the shell only with `focus.shell`) and their other ends.
 * @param {Focus} focus
 * @returns {{ places: Set<string>, edges: Set<string>, live: Set<string>, at: string | null,
 *   numbers: Map<string, { n: number, now: boolean }[]>, marks: Map<string, number[]>, words: Map<string, string> }}
 */
export function litOf(map, focus) {
  const lit = {
    places: new Set(),
    edges: new Set(),
    live: new Set(),
    at: null,
    numbers: new Map(),
    marks: new Map(),
    words: new Map(),
  };
  const story = map.stories.find((one) => one.id === focus.story);
  if (story) {
    story.steps.forEach((step, index) => {
      const now = index === focus.step;
      lit.places.add(step.place);
      add(lit.numbers, step.place, { n: index + 1, now });
      for (const key of step.hops) {
        const edge = map.edges.find((one) => one.key === key);
        lit.edges.add(key);
        lit.places.add(edge.from).add(edge.to);
        add(lit.marks, key, index + 1);
        const use = edge.uses.find((one) => one.story === story.id && one.step === step.id);
        lit.words.set(key, use?.label ?? wordsOf(edge));
        if (now) {
          lit.live.add(key);
        }
      }
    });
    lit.at = story.steps[focus.step]?.place ?? null;
    return lit;
  }
  if (focus.place) {
    lit.places.add(focus.place);
    for (const edge of map.edges) {
      if ((edge.from === focus.place || edge.to === focus.place) && (focus.shell || !edge.shell)) {
        lit.edges.add(edge.key);
        lit.places.add(edge.from).add(edge.to);
      }
    }
  }
  return lit;
}

/**
 * The stories of `map` that `text` finds: each of its words is in the name of the story, what it is about, a step,
 * or the name of a place of its path. An empty text finds all.
 */
export function findStories(map, text) {
  const words = text.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const names = new Map(map.places.map((place) => [place.id, place.name]));
  return map.stories.filter((story) => {
    const all = [
      story.story,
      story.about,
      ...story.steps.flatMap((step) => [step.action, step.caption, names.get(step.place), ...step.here]),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => all.includes(word));
  });
}
