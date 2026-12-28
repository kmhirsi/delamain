export const THREAT_DOC = 'docs/agents/threat-model.json';
export const STATES = [
  ['open', 'Open'],
  ['accepted', 'Accepted'],
  ['guarded', 'Guarded'],
];

const RANK = { guarded: 0, accepted: 1, open: 2 };
const NO_MODEL = { state: 'none', actors: [], assets: [], threats: [], problems: [], digest: null, confirmedAt: null };
const DRAWN = new Set(['draft', 'changed', 'confirmed']);

const joined = new WeakMap();

export const holesOf = ({ audit }) => (audit?.findings ?? []).filter((one) => one.state === 'open' && !one.problem);

const ATTACKED = /\.(?:[cm]?[jt]s|[jt]sx|pyw?|go|rs|cc|cpp|cxx|hh|hpp|hxx|inl|c|h)$/iu;

export const canAttack = ({ guard }) => Boolean(guard && !guard.problem && ATTACKED.test(guard.file));

function audited(threat, audit) {
  if (!audit) {
    return threat;
  }
  const doubted = threat.state === 'guarded' && holesOf({ audit }).length > 0;
  return { ...threat, audit, ...(doubted ? { state: 'open', doubted } : {}) };
}

const attacked = (threat, attack) => (attack ? { ...threat, attack } : threat);

const ownOf = (all, id) => (all && Object.hasOwn(all, id) ? all[id] : null);

export function threatModelOf(snapshot) {
  const { threatModel = null, audits = null, attacks = null } = snapshot ?? {};
  if (!threatModel || !(audits || attacks)) {
    return threatModel ?? NO_MODEL;
  }
  const held = joined.get(threatModel);
  if (held?.audits === audits && held.attacks === attacks) {
    return held.model;
  }
  const threats = threatModel.threats.map((one) =>
    attacked(audited(one, ownOf(audits, one.id)), ownOf(attacks, one.id)),
  );
  const model = { ...threatModel, threats };
  joined.set(threatModel, { audits, attacks, model });
  return model;
}

export const isDrawn = (model) => DRAWN.has(model.state);
export const isDraft = (model) => ['draft', 'changed'].includes(model.state);
export const baseName = (file) => file.split('/').at(-1);

const plural = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;

export function pickOf(model, query) {
  const threat = model.threats.find((one) => one.id === query.threat) ?? null;
  const who = threat ? null : ([...model.actors, ...model.assets].find((one) => one.id === query.who) ?? null);
  return { threat, who };
}

export const outOf = (threat) => `#${threat.id}`;

export const keptThreats = (model, dropped) =>
  dropped.size === 0
    ? model.threats
    : model.threats.filter((one) => ![one.from, one.to, outOf(one)].some((id) => dropped.has(id)));

export function threatsOf(threats, { threat, who }) {
  if (threat) {
    return threats.filter((one) => one.id === threat.id);
  }
  return who ? threats.filter((one) => one.from === who.id || one.to === who.id) : threats;
}

const placesOf = (threat) => [...threat.in, threat.guard, ...holesOf(threat)].filter(Boolean);

export const pathOf = (threat) => [
  ...new Set(
    placesOf(threat)
      .filter((one) => one.line !== null || !one.problem)
      .map((one) => one.file),
  ),
];

function worst(pairs) {
  const found = new Map();
  for (const [file, state] of pairs) {
    if (!found.has(file) || RANK[state] > RANK[found.get(file)]) {
      found.set(file, state);
    }
  }
  return found;
}

export const tintsOf = (threats) => worst(threats.flatMap((one) => pathOf(one).map((file) => [file, one.state])));

export const shieldsOf = (threats) =>
  worst(
    threats
      .filter((one) => one.guard && !one.guard.problem && one.state !== 'open')
      .map((one) => [one.guard.file, one.state]),
  );

export const holeFiles = (threats) => new Set(threats.flatMap((one) => holesOf(one).map(({ file }) => file)));

export const openAt = (threats, id) =>
  threats.filter((one) => one.state === 'open' && (one.from === id || one.to === id)).length;

export function lineAt(threats, file, picked = null) {
  const own = threats.filter((one) => placesOf(one).some((place) => place.file === file && !place.problem));
  const ranked = own.toSorted((a, b) => RANK[b.state] - RANK[a.state]);
  const first = own.find((one) => one.id === picked) ?? ranked[0];
  const lines = first ? placesOf(first).filter((place) => place.file === file) : [];
  return lines.find((place) => place.line)?.line ?? null;
}

export function waysOfThreat(snapshot, threat) {
  const files = new Set(pathOf(threat));
  return [...new Set((snapshot.ways?.found ?? []).filter((one) => files.has(one.file)).map((one) => one.way))];
}

function lineOfWay(snapshot, file) {
  const own = snapshot.ways?.found?.filter((one) => one.file === file) ?? [];
  return (own.find((one) => !one.quiet) ?? own[0])?.lines[0] ?? null;
}

export const codeLine = (snapshot, file, query) =>
  lineAt(threatModelOf(snapshot).threats, file, query.threat) ??
  (query.lens === 'security' ? lineOfWay(snapshot, file) : null);

const groupsOf = (ways) =>
  [...Map.groupBy(ways, (one) => one.way)].map(([id, rows]) => ({
    id,
    side: rows[0].side,
    name: rows[0].name,
    rows,
  }));

export function waysFor(snapshot) {
  const named = new Set(threatModelOf(snapshot).threats.flatMap(pathOf));
  const found = snapshot.ways?.found ?? [];
  const loud = found.filter((one) => !one.quiet);
  const product = loud.filter((one) => !one.dev);
  return {
    product: groupsOf(product),
    dev: groupsOf(loud.filter((one) => one.dev)),
    quiet: groupsOf(found.filter((one) => one.quiet && !one.dev)),
    unnamed: groupsOf(product.filter((one) => !named.has(one.file))),
    unread: snapshot.ways?.unread ?? [],
  };
}

export const countIn = (groups) => groups.reduce((sum, group) => sum + group.rows.length, 0);

const SIDES = ['out', 'danger', 'in'];

export const wayTints = (snapshot) => {
  const tints = new Map();
  for (const { file, side, dev, quiet: hushed } of snapshot.ways?.found ?? []) {
    if (!dev && !hushed && SIDES.indexOf(side) > SIDES.indexOf(tints.get(file))) {
      tints.set(file, side);
    }
  }
  return tints;
};

export function countWords(threats) {
  const words = STATES.map(([state]) => [threats.filter((one) => one.state === state).length, state])
    .filter(([count]) => count > 0)
    .map(([count, state]) => `${count} ${state}`);
  return `${plural(threats.length, 'threat')}${words.length > 0 ? `: ${words.join(', ')}` : ''}`;
}

export function threatLook(snapshot) {
  const model = threatModelOf(snapshot);
  if (model.state === 'none') {
    return { n: 0, tone: 'amber', mark: 'need', none: 'No threat model yet' };
  }
  if (model.state === 'broken') {
    return { n: 0, tone: 'red', mark: 'need', none: 'Threat model broken' };
  }
  const n = model.threats.filter((one) => one.state === 'open').length;
  const draft = isDraft(model) ? ' · draft' : '';
  return {
    n,
    tone: n > 0 ? 'red' : null,
    words: `${n === 1 ? 'open threat' : 'open threats'}${draft}`,
    none: `No open threat${draft}`,
    ...(n === 0 && draft ? { mark: 'need', tone: 'amber' } : {}),
  };
}

export function dockFiles(snapshot, threats, onMap) {
  const build = snapshot.build ?? [];
  return [...new Set([...tintsOf(threats).keys(), ...build])].filter((file) => !onMap(file));
}

const quiet = new WeakMap();

export function threatWorld(world) {
  if (!quiet.has(world)) {
    const parts = world.parts.map((part) =>
      Object.assign({}, part, {
        badges: [],
        tags: [],
        faceless: false,
        hasInterface: false,
        areas: part.areas.map((area) =>
          Object.assign({}, area, {
            files: area.files.map((file) => Object.assign({}, file, { interface: false, around: false })),
          }),
        ),
      }),
    );
    const boxes = [...parts, ...(world.fold ? [world.fold] : [])].map((one) => one.rect);
    const right = Math.max(...boxes.map((r) => r.x + r.width));
    quiet.set(world, {
      ...world,
      parts,
      width: right,
      user: null,
      captions: [],
      stories: [],
      storyWires: [],
      storyPaths: {},
      wires: [],
      outside: [],
      pins: [],
      tiers: world.tiers.filter((tier) => tier.name !== 'outside'),
    });
  }
  return quiet.get(world);
}

export function boundsOf(world) {
  const rects = [...world.parts, ...(world.fold ? [world.fold] : [])].map((one) => one.rect);
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(world.caption?.y ?? Infinity, ...rects.map((r) => r.y)) - 8;
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}
