export const CATEGORIES = [
  { id: 'build', name: 'Build a feature' },
  { id: 'run', name: 'Steer a run' },
  { id: 'answer', name: 'Answer the agents' },
  { id: 'read', name: 'Read what happened' },
  { id: 'repo', name: 'Know the repo' },
  { id: 'around', name: 'Get around' },
];

const VIEWS = {
  home: 'Home',
  map: 'Execution',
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
  remote: 'Remote control',
};

const SURFACES = [
  ['section.ex-box', 'ticket', 'Ticket box', 'panel'],
  ['section.orbit-win', 'orchestrator', 'Orchestrator window', 'panel'],
  ['section.ag-box', 'stage', 'Agent box', 'panel'],
  ['dialog.command-box', 'command', 'Command box', 'dialog'],
  ['dialog.ask.delegate', 'delegate', 'Delegate', 'dialog'],
  ['dialog.ask.question-popup', 'question', 'Question popup', 'dialog'],
  ['dialog.ask "Fix', 'fix', 'Fix a check', 'dialog'],
  ['dialog.ask "Debug', 'debug', 'Debug a ticket', 'dialog'],
  ['dialog.ask.remote-ask', 'turnoff', 'Turn off Remote control?', 'dialog'],
  ['dialog.ask', 'ask', 'Ask an agent', 'dialog'],
  ['div#inbox-tray', 'tray', 'Inbox tray', 'panel'],
  ['section#panel', 'panel', 'Panel', 'panel'],
  ['div#provider-menu', 'provider', 'Provider menu', 'panel'],
  ['dialog.here-sheet', 'sheet', 'Delamain sheet', 'panel'],
  ['dialog.fv', 'file', 'File viewer', 'dialog'],
];

const SOURCES = {
  map: ['views/execution/', 'views/map/'],
  feature: ['views/execution/', 'views/feature/'],
  session: ['views/plan/'],
  docs: ['views/health/'],
  ticket: ['views/execution/', 'views/inspector/'],
  orchestrator: ['views/inspector/'],
  stage: ['views/agents/'],
  command: ['shell/'],
  delegate: ['views/feature/'],
  question: ['views/inbox/'],
  fix: ['views/inspector/', 'views/health/'],
  debug: ['views/inspector/'],
  ask: ['views/inspector/', 'views/agents/'],
  tray: ['shell/'],
  panel: ['shell/'],
  provider: ['shell/'],
  remote: ['views/remote/', 'shell/'],
  turnoff: ['shell/', 'views/remote/'],
  sheet: ['shell/'],
  file: ['shell/'],
};

export const PLACE_IDS = [...Object.keys(VIEWS), ...SURFACES.map((surface) => surface[1])];

export function sourcesOf(place) {
  if (Object.hasOwn(SOURCES, place.id)) {
    return SOURCES[place.id];
  }
  if (Object.hasOwn(VIEWS, place.id)) {
    return [`views/${place.id}/`];
  }
  return place.in && place.in !== place.id ? sourcesOf({ id: place.in }) : [];
}

const SHELL_KEYS = /^(view:|command$|panel$)/u;
const WORDS = 32;

function surfaceOf(name) {
  return SURFACES.find(([start]) => name.startsWith(start))?.[1] ?? null;
}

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

export function wordsOf(label) {
  const text = String(label ?? '')
    .split(',')[0]
    .replace(/ Ctrl K$/u, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return text.length > WORDS ? `${text.slice(0, WORDS - 1)}…` : text;
}

function ofShell(act) {
  return act.control?.area === 'shell' || (act.kind === 'key' && SHELL_KEYS.test(act.action ?? ''));
}

function pathOf(journey, hop, did, declare) {
  const { acts, hashes } = journey.uses;
  const state = { view: placeOfHash(hashes[0]?.hash), open: [], named: null };
  const at = () => state.named ?? state.open.at(-1) ?? state.view;
  const base = journey.base ?? journey.id;
  return journey.steps.map((step) => {
    const hops = [];
    const here = [];
    const went = step.none
      ? 'none'
      : step.unreached
        ? 'unreached'
        : step.diverged
          ? 'diverged'
          : step.failed
            ? 'failed'
            : 'walked';
    const done = ['none', 'unreached', 'diverged'].includes(went) ? [] : acts.filter((one) => one.step === step.id);
    const left = step.place ? null : state.named;
    if (!step.place && done.length > 0) {
      state.named = null;
    }
    const direct = Boolean(step.place) && went === 'walked' && done.length === 1;
    for (const [index, act] of done.entries()) {
      if (index > 0 && step.place && went === 'walked' && state.named !== step.place.id) {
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
        state.view = view;
        state.open = [];
      }
      state.open.push(...effect.opened.map(surfaceOf).filter(Boolean));
      if (direct) {
        declare(step.place);
        state.named = step.place.id;
      }
      const words = wordsOf(act.label ?? act.control?.label ?? act.kind);
      const from = index === 0 && left ? left : before;
      const way =
        at() === before
          ? null
          : hop(from, at(), { story: journey.id, step: step.id, label: words, shell: !direct && ofShell(act) });
      if (act.control) {
        did(from, {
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
      state: went,
      why: step.none ?? step.diverged?.why ?? step.failed ?? null,
      diverged: step.diverged
        ? {
            kind: step.diverged.kind,
            label: step.diverged.label ?? null,
            selector: step.diverged.selector ?? null,
            by: step.diverged.by ?? null,
            media: step.diverged.media ?? null,
          }
        : null,
      behind: step.behind ?? null,
      shot: step.shot ? `${base}/${step.shot}` : null,
      clip: step.clip?.map(({ file, at: time }) => ({ file: `${base}/${file}`, at: time })) ?? null,
      trigger: step.trigger ?? null,
      place: at(),
      hops,
      here,
    };
  });
}

const idOf = (control) => `${control.area}
${control.key}`;

const screenOf = (journey, step) => ({
  size: journey.size,
  controls: journey.steps.find((one) => one.id === step.id)?.controls ?? [],
});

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
  const done = new Map();
  const screens = new Map();
  const bars = new Map();
  const used = new Set();
  const did = (from, use) => {
    const known = done.get(from) ?? done.set(from, new Map()).get(from);
    used.add(use.control);
    for (const uses of use.control.startsWith('shell\n') ? [known, bars] : [known]) {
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
      none: journey.none ?? null,
      retried: journey.retried ?? false,
      steps,
    };
  });
  for (const one of places.values()) {
    const screen = screens.get(one.id);
    one.size = screen?.size ?? null;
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
    one.gaps = controls
      .filter((control) => !used.has(idOf(control)))
      .map((control) => ({ box: control.box, label: wordsOf(control.label), shell: control.area === 'shell' }));
    one.controls = controls.length;
  }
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
