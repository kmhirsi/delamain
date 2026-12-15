// The map of the journeys, for the Design view: the places of the app that the journeys were in (a view, or a panel
// or a dialog that opens over one), and each way from one place to another that a journey used. It is made from
// what the capture wrote of each journey: its steps (`journey.json`) and its uses (`interactions.json`).
// Pure: no file and no browser.

/** The categories of the stories, in the order the Design view lists them. A story names one as its `category`. */
export const CATEGORIES = [
  { id: 'build', name: 'Build a feature' },
  { id: 'run', name: 'Steer a run' },
  { id: 'answer', name: 'Answer the agents' },
  { id: 'read', name: 'Read what happened' },
  { id: 'repo', name: 'Know the repo' },
  { id: 'around', name: 'Get around' },
];

/** The views that are a place: a view of the router, a plan session, or the docs reader of Health. */
const VIEWS = {
  map: 'Map',
  feature: 'Feature',
  plan: 'Plan',
  session: 'Plan session',
  inbox: 'Inbox',
  agents: 'Agents',
  insights: 'Insights',
  codebase: 'Codebase',
  health: 'Health',
  docs: 'Docs reader',
  design: 'Design',
  ui: 'UI',
};

/** What opens over a view and is a place of its own: the start of its name in a use, its id, its name, its kind. */
const SURFACES = [
  ['aside#inspector › .ticket', 'ticket', 'Ticket inspector', 'panel'],
  ['aside#inspector › .orch', 'orchestrator', 'Orchestrator', 'panel'],
  ['aside#inspector › .pipe-settings', 'stage', 'Stage settings', 'panel'],
  ['dialog.command-box', 'command', 'Command box', 'dialog'],
  ['dialog.ask.delegate', 'delegate', 'Delegate', 'dialog'],
  ['dialog.ask.question-popup', 'question', 'Question popup', 'dialog'],
  ['dialog.proof', 'proof', 'Proof', 'dialog'],
  ['dialog.ask "Fix', 'fix', 'Fix a check', 'dialog'],
  ['dialog.ask "Debug', 'debug', 'Debug a ticket', 'dialog'],
  ['dialog.ask', 'ask', 'Ask an agent', 'dialog'],
  ['div#inbox-tray', 'tray', 'Inbox tray', 'panel'],
  ['section#panel', 'panel', 'Panel', 'panel'],
  ['div#provider-menu', 'provider', 'Provider menu', 'panel'],
];

/**
 * The folders under `webui/v2/` whose code draws a place that is not the view of its own name: the view a surface
 * opens over, or the shell. A view `v` is drawn by `views/<v>/`, and a place a step names by the view it is `in`.
 */
const SOURCES = {
  map: ['views/map/', 'views/home/'],
  session: ['views/plan/'],
  docs: ['views/health/'],
  ticket: ['views/inspector/'],
  orchestrator: ['views/inspector/'],
  stage: ['views/agents/'],
  command: ['shell/'],
  delegate: ['views/feature/'],
  question: ['views/inbox/'],
  proof: ['views/inbox/'],
  fix: ['views/inspector/', 'views/health/'],
  debug: ['views/inspector/'],
  ask: ['views/inspector/', 'views/agents/'],
  tray: ['shell/'],
  panel: ['shell/'],
  provider: ['shell/'],
};

/** The ids of the views and of the surfaces: the places that no step has to name. */
export const PLACE_IDS = [...Object.keys(VIEWS), ...SURFACES.map((surface) => surface[1])];

/**
 * The folders of the code that draws `place`, relative to `webui/v2/`, each ending in `/`; [] for a place of no
 * known view. A change in one of them can change the shot of the place: its capture is then out of date.
 * @param {{ id: string, in?: string }} place
 * @returns {string[]}
 */
export function sourcesOf(place) {
  if (Object.hasOwn(SOURCES, place.id)) {
    return SOURCES[place.id];
  }
  if (Object.hasOwn(VIEWS, place.id)) {
    return [`views/${place.id}/`];
  }
  return place.in && place.in !== place.id ? sourcesOf({ id: place.in }) : [];
}

/** The keys that work on every view: they are of the shell, not of the place they are pressed in. */
const SHELL_KEYS = /^(view:|command$|panel$)/u;
/** The most characters of the words of a use. */
const WORDS = 32;

/** The id of the surface that the name `name` of a use opens or closes; null for a menu or a tip. */
function surfaceOf(name) {
  return SURFACES.find(([start]) => name.startsWith(start))?.[1] ?? null;
}

/**
 * The place of the view of `hash`: `#plan/dark-mode` is a plan session, `#health/docs/rules` the docs reader, and any
 * other hash the view of its first segment (`map` for none).
 * @param {string | null | undefined} hash
 */
export function placeOfHash(hash) {
  const [view = '', rest = ''] = (hash ?? '').replace(/^#\/?/u, '').split('?')[0].split('/');
  if (view === 'plan' && rest) {
    return 'session';
  }
  if (view === 'health' && rest === 'docs') {
    return 'docs';
  }
  return view || 'map';
}

/** The words of a use on the map: its label up to the first comma, with no key hint, at most 32 characters. */
export function wordsOf(label) {
  const text = String(label ?? '')
    .split(',')[0]
    .replace(/ Ctrl K$/u, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return text.length > WORDS ? `${text.slice(0, WORDS - 1)}…` : text;
}

/** Whether the use `act` is of the shell: a control of its bars, or a key that works on every view. */
function ofShell(act) {
  return act.control?.area === 'shell' || (act.kind === 'key' && SHELL_KEYS.test(act.action ?? ''));
}

/**
 * The path of one journey over the places: for each step the place it ends in, the ways it took to get there
 * (`hops`) and what it did with no change of place (`here`).
 * @param {{ id: string, steps: object[], uses: { acts: object[], hashes: { hash: string, step: string }[] } }} journey
 * @param {(from: string, to: string, use: object) => string} hop records a way, and gives its key
 * @param {(place: string, use: { control: string, label: string, to: string | null, way: string | null, story: string, step: string }) => void} did
 *   records what a control did from a place: the way it took, or nothing of the kind
 * @param {(place: { id: string, name: string, kind?: string, in?: string }) => void} declare records a place that a step
 *   names (`step.place`): a tab, a menu or a part of a screen, which no surface of the page tells
 */
function pathOf(journey, hop, did, declare) {
  const { acts, hashes } = journey.uses;
  const state = { view: placeOfHash(hashes[0]?.hash), open: [], named: null };
  const at = () => state.named ?? state.open.at(-1) ?? state.view;
  const base = journey.base ?? journey.id;
  return journey.steps.map((step) => {
    const hops = [];
    const here = [];
    // A step the target has none of, or that the walk did not reach, did nothing.
    const went = step.none ? 'none' : step.unreached ? 'unreached' : step.failed ? 'failed' : 'walked';
    const done = went === 'none' || went === 'unreached' ? [] : acts.filter((one) => one.step === step.id);
    // A place that a step named holds until a step that does something else, or names another: what the step does
    // first, it does there.
    if (!step.place && done.length > 0) {
      state.named = null;
    }
    for (const [index, act] of done.entries()) {
      if (index > 0 && step.place && went === 'walked' && state.named !== step.place.id) {
        // The first use opened the place that the step names: the others are done in it.
        const from = at();
        declare(step.place);
        state.named = step.place.id;
        hops.push(
          hop(from, at(), {
            story: journey.id,
            step: step.id,
            label: wordsOf(done[index - 1].label ?? step.action),
            shell: false,
          }),
        );
      }
      const before = at();
      const effect = act.effect ?? { route: null, opened: [], closed: [] };
      const closed = new Set(effect.closed.map(surfaceOf));
      state.open = state.open.filter((id) => !closed.has(id));
      const view = effect.route ? placeOfHash(effect.route.to) : state.view;
      if (view !== state.view) {
        // What was open over the view before does not follow to the next one.
        state.view = view;
        state.open = [];
      }
      state.open.push(...effect.opened.map(surfaceOf).filter(Boolean));
      const words = wordsOf(act.label ?? act.control?.label ?? act.kind);
      const way =
        at() === before
          ? null
          : hop(before, at(), { story: journey.id, step: step.id, label: words, shell: ofShell(act) });
      if (act.control) {
        did(before, {
          control: idOf(act.control),
          label: words,
          to: way && at(),
          way,
          story: journey.id,
          step: step.id,
        });
      }
      if (way) {
        hops.push(way);
      } else if (act.kind !== 'type' && !here.includes(words)) {
        here.push(words);
      }
    }
    // A step can move with no use: the story changes the scene, or sets the address. The last hash says where to.
    const last = hashes.findLast((one) => one.step === step.id);
    if (last && placeOfHash(last.hash) !== state.view) {
      const before = at();
      state.view = placeOfHash(last.hash);
      state.open = [];
      hops.push(hop(before, at(), { story: journey.id, step: step.id, label: wordsOf(step.action), shell: false }));
    }
    if (step.place && went === 'walked') {
      const before = at();
      declare(step.place);
      state.named = step.place.id;
      if (at() !== before) {
        hops.push(
          hop(before, at(), {
            story: journey.id,
            step: step.id,
            label: wordsOf(done.at(-1)?.label ?? step.action),
            shell: false,
          }),
        );
      }
    }
    return {
      id: step.id,
      action: step.action,
      caption: step.caption,
      // How the step went on this target: walked, failed (its control is not there, or what it lands on never
      // shows), unreached (after a step that failed) or none (the target has no such step, and `why` says why).
      state: went,
      why: step.none ?? step.failed ?? null,
      shot: step.shot ? `${base}/${step.shot}` : null,
      // The frames of the move into the step, and the box of what the owner pressed on the screen before it.
      clip: step.clip?.map(({ file, at: time }) => ({ file: `${base}/${file}`, at: time })) ?? null,
      trigger: step.trigger ?? null,
      place: at(),
      hops,
      here,
    };
  });
}

/** What tells a control from the others: where it sits, and its key. */
const idOf = (control) => `${control.area}
${control.key}`;

/** The screen behind the shot of `step` of `journey`: its size, and the controls on it with their boxes. */
const screenOf = (journey, step) => ({
  size: journey.size,
  controls: journey.steps.find((one) => one.id === step.id)?.controls ?? [],
});

/** The place `id` with nothing known of it yet. */
function blank(id) {
  const surface = SURFACES.find((one) => one[1] === id);
  return {
    id,
    name: surface ? surface[2] : (VIEWS[id] ?? id),
    kind: surface ? surface[3] : 'view',
    shot: null,
    size: null,
    spots: [],
    gaps: [],
    actions: [],
    features: [],
  };
}

/**
 * The map of `journeys`: the categories, each story with its path, the places, the ways between them and the
 * features of the shell. A way (`edge`) holds each use of it; it is of the shell when every use is. A place holds
 * the features of the coverage part that names it (`place`), what the journeys did in it with no change of place,
 * and of the controls on its shot (`controls`: how many) those a journey used from it (`spots`) and those that no
 * journey used at all (`gaps`).
 * @param {{ journeys: object[], coverage: { area: string, place?: string | null, features: object[] }[] }} input
 *   a journey: `{ id, story, about, category, theme, size, steps, uses: { acts, hashes } }`
 */
export function mapOf({ journeys, coverage }) {
  const places = new Map();
  const edges = new Map();
  const place = (id) => places.get(id) ?? places.set(id, blank(id)).get(id);
  const declare = ({ id, name, kind = 'tab', in: inside }) => Object.assign(place(id), { name, kind, in: inside });
  const hop = (from, to, use) => {
    const key = `${from}>${to}`;
    place(from);
    place(to);
    const edge = edges.get(key) ?? edges.set(key, { key, from, to, uses: [] }).get(key);
    edge.uses.push(use);
    return key;
  };
  // What each control did from each place, and the screen behind the shot of each place.
  const done = new Map();
  const screens = new Map();
  // What each control of the shell did, from any place: its bars are the same on every screen.
  const bars = new Map();
  // Each control that a journey used, from any place.
  const used = new Set();
  const did = (from, use) => {
    const known = done.get(from) ?? done.set(from, new Map()).get(from);
    used.add(use.control);
    for (const uses of use.control.startsWith('shell\n') ? [known, bars] : [known]) {
      // A control that takes a way says more than the same one that stays.
      if (!uses.has(use.control) || (use.way && !uses.get(use.control).way)) {
        uses.set(use.control, use);
      }
    }
  };
  const stories = journeys.map((journey) => {
    const steps = pathOf(journey, hop, did, declare);
    for (const step of steps.filter((one) => one.state === 'walked')) {
      const { actions } = place(step.place);
      actions.push(...step.here.filter((words) => !actions.includes(words)));
      // The shot of a place is the first a journey has of it.
      if (!place(step.place).shot) {
        place(step.place).shot = step.shot;
        screens.set(step.place, screenOf(journey, step));
      }
    }
    return {
      id: journey.id,
      story: journey.story,
      about: journey.about ?? '',
      category: journey.category,
      base: journey.base ?? journey.id,
      // Why the target has none of this story; null for a story it has.
      none: journey.none ?? null,
      steps,
    };
  });
  for (const one of places.values()) {
    const screen = screens.get(one.id);
    one.size = screen?.size ?? null;
    // A spot: a control on the shot that a journey used from this place, with where it leads. A control of the
    // shell that a journey used from another place leads to the same place from here: no step shows that move.
    const known = done.get(one.id) ?? new Map();
    const controls = screen?.controls ?? [];
    one.spots = controls
      .filter((control) => known.has(idOf(control)) || bars.has(idOf(control)))
      .map((control) => {
        const own = known.get(idOf(control));
        const shell = control.area === 'shell';
        const { label, to, way, story, step } = own ?? bars.get(idOf(control));
        return own
          ? { box: control.box, label, shell, to, way, story, step }
          : { box: control.box, label, shell, to: to === one.id ? null : to, way: null, story: null, step: null };
      });
    // A gap: a control on the shot that no journey used, from any place.
    one.gaps = controls
      .filter((control) => !used.has(idOf(control)))
      .map((control) => ({ box: control.box, label: wordsOf(control.label), shell: control.area === 'shell' }));
    one.controls = controls.length;
  }
  // A way that no control of the shot of its place takes (the shot is of another state of the place): it starts where
  // its step pressed, which is on the shot of the place the story was at.
  for (const story of stories) {
    for (const step of story.steps.filter((one) => one.trigger && one.hops.length > 0)) {
      const edge = edges.get(step.hops[0]);
      const from = edge && places.get(edge.from);
      const use = edge?.uses.find((one) => one.story === story.id && one.step === step.id);
      if (from && use && !from.spots.some((spot) => spot.way === edge.key)) {
        from.spots.push({
          box: step.trigger,
          label: use.label,
          shell: use.shell,
          to: edge.to === from.id ? null : edge.to,
          way: edge.key,
          story: story.id,
          step: step.id,
        });
      }
    }
  }
  for (const part of coverage) {
    if (part.place && places.has(part.place)) {
      places.get(part.place).features.push(...part.features);
    }
  }
  return {
    categories: CATEGORIES.filter((category) => stories.some((story) => story.category === category.id)),
    stories,
    places: [...places.values()],
    edges: [...edges.values()].map((edge) => Object.assign(edge, { shell: edge.uses.every((use) => use.shell) })),
    shell: coverage.filter((part) => !part.place),
  };
}

/**
 * The map `map` of a target with what it does not reach of `reference`, the map of the reference target: each
 * place and each way of the reference that the map has none of, marked `absent`. An absent place has no shot.
 * @returns the map, with `absent: { places, ways }`: how many of each
 */
export function absentOf(map, reference) {
  const have = new Set(map.places.map((place) => place.id));
  const ways = new Set(map.edges.map((edge) => edge.key));
  const size = map.places.find((place) => place.size)?.size ?? null;
  const places = reference.places
    .filter((place) => !have.has(place.id))
    .map(({ id, name, kind, features }) =>
      Object.assign(blank(id), { name, kind, features, size, controls: 0, absent: true }),
    );
  const edges = reference.edges
    .filter((edge) => !ways.has(edge.key))
    .map((edge) => Object.assign({}, edge, { absent: true }));
  return {
    ...map,
    places: [...map.places, ...places],
    edges: [...map.edges, ...edges],
    absent: { places: places.length, ways: edges.length },
  };
}
