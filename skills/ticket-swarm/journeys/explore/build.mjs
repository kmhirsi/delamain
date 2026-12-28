import { divergenceWords } from '../diverge.mjs';
import { absentOf } from '../places.mjs';
import { KINDS, SCHEMES, TARGETS, VARIANTS } from '../targets.mjs';

export const AROUND = { id: 'around', name: 'Get around' };

export function slugOf(words, taken) {
  const base =
    String(words ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'place';
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) {
    slug = `${base}-${n}`;
  }
  taken.add(slug);
  return slug;
}

export function nameOf({ heading, dialog, title, route }) {
  const words = [dialog, heading, title].find((one) => typeof one === 'string' && one.trim());
  if (words) {
    return words.trim().replace(/\s+/gu, ' ').slice(0, 48);
  }
  return route === '/' || !route ? 'Start' : route;
}

export function kindOf(state, parent) {
  if (state.dialog) {
    return 'dialog';
  }
  if (!parent || state.route !== parent.route) {
    return 'view';
  }
  return state.expanded ? 'panel' : 'tab';
}

function namedApart(name, via, given) {
  const label = via?.label?.trim();
  const first = given.has(name) && label && label !== name ? `${name}: ${label}` : name;
  let own = first;
  for (let n = 2; given.has(own); n += 1) {
    own = `${first} (${n})`;
  }
  given.add(own);
  return own;
}

export function walkOf(explored) {
  const taken = new Set();
  const given = new Set();
  const ids = new Map();
  const places = explored.states.map((state) => {
    const parent = explored.states[state.parent] ?? null;
    const id = slugOf(nameOf(state), taken);
    ids.set(state.index, id);
    return { state, parent, id, name: namedApart(nameOf(state), state.via, given), kind: kindOf(state, parent) };
  });
  const roots = new Map();
  for (const place of places) {
    const root = place.state.root;
    roots.set(root, [...(roots.get(root) ?? []), place]);
  }
  const storyIds = new Set();
  const stories = [...roots.entries()].map(([root, group]) => {
    const head = group[0];
    const words = root === '/' ? 'the start' : head.name;
    return {
      id: slugOf(`visit-${root === '/' ? 'start' : head.id}`, storyIds),
      story: `Look around ${words}`,
      about: `Every place Delamain reached from ${root === '/' ? 'the first screen' : root}, pressing what each one shows.`,
      root,
      places: group,
    };
  });
  return { places, stories, ids };
}

export function mapOf(walk, seen, { target, scheme, size, lost = new Map() }) {
  const places = new Map();
  const edges = new Map();
  const stories = walk.stories.map((one) => {
    const steps = one.places.map((place, n) => {
      const got = seen.get(place.id);
      const step = {
        id: `s${n + 1}`,
        action: place.state.via ? `Press ${place.state.via.label}` : `Open ${place.state.route}`,
        caption: place.name,
        state: got ? 'walked' : lost.has(place.id) ? 'diverged' : 'unreached',
        why: got
          ? null
          : lost.has(place.id)
            ? divergenceWords(lost.get(place.id))
            : (place.why ?? 'This place did not show on this screen.'),
        diverged: lost.has(place.id)
          ? { kind: lost.get(place.id).kind, label: lost.get(place.id).label, selector: null, by: null, media: null }
          : null,
        behind: null,
        shot: got?.shot ?? null,
        clip: null,
        trigger: got?.via?.box ?? null,
        place: place.id,
        hops: [],
        here: [],
      };
      if (got && place.parent && place.state.via) {
        const from = walk.ids.get(place.parent.index);
        const key = `${from}>${place.id}`;
        const edge = edges.get(key) ?? edges.set(key, { key, from, to: place.id, uses: [], shell: false }).get(key);
        edge.uses.push({ story: one.id, step: step.id, label: place.state.via.label, shell: false });
        step.hops.push(key);
      }
      return step;
    });
    return { id: one.id, story: one.story, about: one.about, category: AROUND.id, base: 'explore', none: null, steps };
  });
  for (const place of walk.places) {
    const got = seen.get(place.id);
    if (!got) {
      continue;
    }
    const out = [...edges.values()].filter((edge) => edge.from === place.id);
    const spots = out.flatMap((edge) =>
      edge.uses.slice(0, 1).map((use) => {
        const box = seen.get(edge.to)?.via?.box ?? null;
        return box
          ? { box, label: use.label, shell: false, to: edge.to, way: edge.key, story: use.story, step: use.step }
          : null;
      }),
    );
    const used = new Set(out.map((edge) => edge.uses[0].label));
    places.set(place.id, {
      id: place.id,
      name: place.name,
      kind: place.kind,
      shot: got.shot,
      size,
      spots: spots.filter(Boolean),
      gaps: got.controls
        .filter((control) => !used.has(control.label))
        .map((control) => Object.assign({}, control, { shell: false })),
      actions: [],
      features: [],
      controls: got.controls.length,
      drawn: got.drawn ?? null,
    });
  }
  return {
    categories: [AROUND],
    stories,
    places: [...places.values()],
    edges: [...edges.values()],
    shell: [],
    target,
    scheme,
  };
}

export function mapsOf(walk, variants) {
  const maps = {};
  for (const { key, target, scheme } of VARIANTS) {
    const got = variants[key];
    if (!got) {
      continue;
    }
    const map = mapOf(walk, got.seen, { target, scheme, size: got.size, lost: got.lost });
    const reference = maps[`${TARGETS[0].id}-${scheme}`] ?? maps[VARIANTS[0].key];
    maps[key] = target === TARGETS[0].id || !reference ? map : absentOf(map, reference);
  }
  const targets = new Set(TARGETS.map((one) => one.id));
  return {
    kinds: KINDS.map((kind) => Object.assign({}, kind, { target: targets.has(kind.id) })),
    schemes: SCHEMES,
    maps,
  };
}

export function stampOf({ maps, folder, commit, at }) {
  const places = {};
  const stories = {};
  for (const map of Object.values(maps.maps)) {
    for (const place of map.places.filter((one) => !one.absent)) {
      places[place.id] = [folder];
    }
    for (const story of map.stories) {
      const went = story.steps.filter((step) => step.state === 'walked').map((step) => step.place);
      const known = stories[story.id]?.places ?? [];
      stories[story.id] = { commit, at, places: [...new Set([...known, ...went])].toSorted() };
    }
  }
  return { version: 1, commit, at, places, stories };
}

const escape = (text) =>
  String(text).replace(/[&<>"]/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function reportOf({ name, maps, report }) {
  const map = maps.maps[VARIANTS[0].key];
  const cards = (map?.places ?? [])
    .map(
      (place) =>
        `<figure><img src="${escape(place.shot)}" alt="" loading="lazy"><figcaption><b>${escape(place.name)}</b> ${escape(place.kind)}</figcaption></figure>`,
    )
    .join('');
  const notes = [
    report.loginWall ? 'A sign-in form stopped the walk: places behind it are missing.' : null,
    report.overflow ? 'The first screen is wider than a phone.' : null,
    report.held > 0 ? `${report.held} requests that would change data were held back.` : null,
    report.blocked.length > 0 ? `Calls to other sites were blocked: ${report.blocked.join(', ')}.` : null,
  ].filter(Boolean);
  return `<!doctype html><meta charset="utf-8"><title>${escape(name)} journeys</title><style>body{font:14px system-ui;margin:16px;background:Canvas;color:CanvasText;color-scheme:light dark}figure{display:inline-block;width:320px;margin:6px;vertical-align:top}img{width:100%;border:1px solid GrayText}</style><h1>${escape(name)}: ${map?.places.length ?? 0} places</h1>${notes.map((note) => `<p>${escape(note)}</p>`).join('')}${cards}`;
}
