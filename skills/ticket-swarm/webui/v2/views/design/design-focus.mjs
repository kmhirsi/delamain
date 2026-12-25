import { seatHash } from '../../shell/seat.mjs';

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
    shell: route.query.shell === 'on',
    spots: route.query.spots === 'on',
    target: route.query.target ?? null,
    scheme: route.query.scheme ?? null,
    load: route.query.load ?? null,
    ...(route.host ? { host: route.host } : {}),
  };
}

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

function addressOf(host, story, query) {
  if (host) {
    return seatHash(host, 'design', story, Object.fromEntries(query));
  }
  return `#design${story ? `/${encodeURIComponent(story)}` : ''}${query.size > 0 ? `?${query}` : ''}`;
}

export function hashOf(focus, map) {
  const story = map.stories.find((one) => one.id === focus.story);
  const query = new URLSearchParams();
  if (story && focus.step > 0 && story.steps[focus.step]) {
    query.set('step', story.steps[focus.step].id);
  }
  if (!story && focus.place) {
    query.set('place', focus.place);
  }
  if (focus.shell) {
    query.set('shell', 'on');
  }
  if (focus.spots) {
    query.set('spots', 'on');
  }
  for (const name of ['target', 'scheme', 'load']) {
    if (focus[name]) {
      query.set(name, focus[name]);
    }
  }
  return addressOf(focus.host, story?.id ?? null, query);
}

export function stepOut(route) {
  if (!route.arg && !route.query.place) {
    return null;
  }
  const query = new URLSearchParams();
  for (const [name, value] of [
    ['shell', 'on'],
    ['spots', 'on'],
    ['target', route.query.target],
    ['scheme', route.query.scheme],
    ['load', route.query.load],
  ]) {
    if (value && route.query[name] === value) {
      query.set(name, value);
    }
  }
  return addressOf(route.host, null, query);
}

export function stepHash(focus, map, by) {
  const story = map.stories.find((one) => one.id === focus.story);
  const step = focus.step + by;
  return story && step >= 0 && step < story.steps.length ? hashOf({ ...focus, step }, map) : null;
}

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

export function pathPlaces(story, map) {
  return [...new Set(story.steps.flatMap((step) => [step.place, ...endsOf(map, step.hops)]))];
}

export function stepPlaces(story, index, map) {
  const step = story.steps[index];
  return [...new Set([step.place, ...endsOf(map, step.hops)])];
}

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

export function startOf(edge, map, focus) {
  const steps = map.stories.find((one) => one.id === focus.story)?.steps ?? [];
  const next = steps[focus.step + 1];
  return next?.trigger && next.hops[0] === edge.key && steps[focus.step].place === edge.from ? next.trigger : null;
}

export function walkOf(story) {
  const count = (...states) => story.steps.filter((step) => states.includes(step.state ?? 'walked')).length;
  const behind = story.steps.filter((step) => step.state === 'unreached' && step.behind).length;
  return {
    steps: story.steps.length,
    walked: count('walked'),
    none: count('none'),
    diverged: count('diverged'),
    behind,
    broken: count('failed', 'unreached') - behind,
  };
}

export function wordsOf(edge) {
  const labels = [...new Set(edge.uses.filter((use) => use.shell === edge.shell).map((use) => use.label))];
  return labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : (labels[0] ?? '');
}

const add = (list, key, value) => list.set(key, [...(list.get(key) ?? []), value]);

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
