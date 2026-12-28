const list = (value) => (Array.isArray(value) ? value.filter((one) => one !== null && one !== undefined) : []);

const capital = (text) => text.replace(/^./u, (first) => first.toUpperCase());

const lastOf = (id) => String(id).split('/').at(-1);

export const sentence = (text) =>
  capital(
    String(text ?? '')
      .split(/\.\s/u)[0]
      .replace(/\.$/u, ''),
  );

const ID_OF = {
  file: (one) => one.path,
  asset: (one) => one.path,
  place: (one) => one.id,
  screen: (one) => one.id,
  way: (one) => `${one.from}>${one.to}`,
};

const idOf = (kind, one) => (ID_OF[kind] ?? ((own) => own.name))(one);

export const itemKey = (kind, one) => `${kind}:${idOf(kind, one)}`;

const item = (kind, one, more) => ({
  key: itemKey(kind, one),
  kind,
  change: one.change ?? 'edit',
  note: one.note ?? '',
  say: sentence(one.note),
  at: [idOf(kind, one)],
  on: list(one.on),
  bad: one.ok === false ? (one.why ?? 'It does not check.') : null,
  state: null,
  why: null,
  ...more,
});

function codeItems(impact) {
  const files = list(impact.files).map((one) =>
    item('file', one, {
      name: lastOf(one.path),
      group: one.area ?? one.part ?? 'Files',
      part: one.part ?? null,
      title: one.path,
      delta: one.delta ?? null,
      read: one.read !== false,
      tickets: list(one.tickets),
    }),
  );
  const faces = list(impact.interfaces).map((one) =>
    item('face', one, {
      name: String(one.name ?? '').replace(/ \(.*/u, ''),
      group: 'Interfaces',
      title: one.name,
      at: [
        one.name,
        ...list(impact.files)
          .map(({ path }) => path)
          .filter((path) => `${one.name} ${one.note ?? ''}`.includes(lastOf(path))),
      ],
    }),
  );
  const deps = list(impact.deps).map((one) => item('dep', one, { name: one.name, group: 'Dependencies' }));
  const assets = list(impact.assets).map((one) =>
    item('asset', one, { name: lastOf(one.path), group: 'Assets', title: one.path }),
  );
  return [...files, ...faces, ...deps, ...assets];
}

function storyItems(impact) {
  const places = list(impact.places);
  const nameOf = (id) => places.find((one) => one.id === id)?.name ?? capital(lastOf(id));
  return [
    ...places.map((one) => item('place', one, { name: nameOf(one.id), group: 'Places', title: one.id })),
    ...list(impact.ways).map((one) =>
      item('way', one, {
        name: `${nameOf(one.from)} → ${nameOf(one.to)}`,
        group: 'Ways',
        say: sentence(one.label ?? one.note),
        at: [one.from, one.to],
      }),
    ),
    ...list(impact.story?.stories).map((one) => item('story', one, { name: one.name, group: 'Stories', at: [] })),
  ];
}

function componentItem(one, screens) {
  const drawing = screens.find(({ component }) => component === one.name)?.id;
  return item('component', one, {
    name: one.name,
    group: 'Components',
    ...(drawing && { drawing, at: [one.name, drawing] }),
  });
}

function uiItems(impact, given) {
  const screens = list(given);
  const agreed = list(impact.components);
  const drawnOnly = screens
    .filter(({ component }) => component && !agreed.some(({ name }) => name === component))
    .map(({ component, exists, note }) => ({ name: component, change: exists ? 'extend' : 'new', note }));
  return [
    ...screens
      .filter(({ component }) => !component)
      .map((one) => item('screen', one, { name: one.title ?? one.name ?? one.id, group: 'Screens', say: '' })),
    ...[...agreed, ...drawnOnly].map((one) => componentItem(one, screens)),
  ];
}

const STRENGTH = [['reused', 'use'], ['remove'], ['modify', 'edit', 'change', 'replace'], ['extend'], ['new', 'add']];

const strengthOf = ({ change }) => STRENGTH.findIndex((words) => words.includes(change));

const joined = (a, b) => (a === b || !b ? a : [a.replace(/\.$/u, ''), b].filter(Boolean).join('. '));

const union = (a, b) => [...new Set([...a, ...b])];

function together(a, b) {
  const [first, second] = strengthOf(b) > strengthOf(a) ? [b, a] : [a, b];
  return {
    ...second,
    ...first,
    note: joined(a.note, b.note),
    say: joined(a.say, b.say),
    at: union(a.at, b.at),
    on: a.on.length > 0 && b.on.length > 0 ? union(a.on, b.on) : [],
    bad: a.bad ?? b.bad,
    ...(a.tickets && { tickets: union(a.tickets, b.tickets), read: a.read && b.read }),
  };
}

function once(items) {
  const found = new Map();
  for (const one of items) {
    found.set(one.key, found.has(one.key) ? together(found.get(one.key), one) : one);
  }
  return [...found.values()];
}

export function contractItems(impact, { screens = [] } = {}) {
  const given = impact ?? {};
  return { code: once(codeItems(given)), story: once(storyItems(given)), ui: once(uiItems(given, screens)) };
}

const drawingFails = ({ drawing }, verdict) => {
  const found = drawing ? verdict?.items?.[`screen:${drawing}`] : null;
  return found?.state === 'off' ? found : null;
};

export function withVerdict(items, verdict) {
  return Object.fromEntries(
    Object.entries(items).map(([part, own]) => {
      const agreed = own.map((one) => ({ ...one, ...verdict?.items?.[one.key], ...drawingFails(one, verdict) }));
      return [part, [...agreed, ...list(verdict?.extra).filter((one) => one.part === part)]];
    }),
  );
}
