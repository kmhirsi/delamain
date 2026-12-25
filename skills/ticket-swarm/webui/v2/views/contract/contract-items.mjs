const list = (value) => (Array.isArray(value) ? value.filter((one) => one !== null && one !== undefined) : []);

const capital = (text) => text.replace(/^./u, (first) => first.toUpperCase());

const lastOf = (id) => String(id).split('/').at(-1);

export const sentence = (text) =>
  capital(
    String(text ?? '')
      .split(/\.\s/u)[0]
      .replace(/\.$/u, ''),
  );

const item = (kind, id, one, more) => ({
  key: `${kind}:${id}`,
  kind,
  change: one.change ?? 'edit',
  note: one.note ?? '',
  say: sentence(one.note),
  at: [id],
  on: list(one.on),
  bad: one.ok === false ? (one.why ?? 'It does not check.') : null,
  state: null,
  why: null,
  ...more,
});

function codeItems(impact) {
  const files = list(impact.files).map((one) =>
    item('file', one.path, one, {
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
    item('face', one.name, one, {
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
  const deps = list(impact.deps).map((one) => item('dep', one.name, one, { name: one.name, group: 'Dependencies' }));
  const assets = list(impact.assets).map((one) =>
    item('asset', one.path, one, { name: lastOf(one.path), group: 'Assets', title: one.path }),
  );
  return [...files, ...faces, ...deps, ...assets];
}

function storyItems(impact) {
  const places = list(impact.places);
  const nameOf = (id) => places.find((one) => one.id === id)?.name ?? capital(lastOf(id));
  return [
    ...places.map((one) => item('place', one.id, one, { name: nameOf(one.id), group: 'Places', title: one.id })),
    ...list(impact.ways).map((one) =>
      item('way', `${one.from}>${one.to}`, one, {
        name: `${nameOf(one.from)} → ${nameOf(one.to)}`,
        group: 'Ways',
        say: sentence(one.label ?? one.note),
        at: [one.from, one.to],
      }),
    ),
    ...list(impact.story?.stories).map((one) =>
      item('story', one.name, one, { name: one.name, group: 'Stories', at: [] }),
    ),
  ];
}

function uiItems(impact, screens) {
  return [
    ...list(screens).map((one) =>
      item('screen', one.id, one, { name: one.title ?? one.name ?? one.id, group: 'Screens', say: '' }),
    ),
    ...list(impact.components).map((one) => item('component', one.name, one, { name: one.name, group: 'Components' })),
  ];
}

export function contractItems(impact, { screens = [] } = {}) {
  const given = impact ?? {};
  return { code: codeItems(given), story: storyItems(given), ui: uiItems(given, screens) };
}

export function withVerdict(items, verdict) {
  return Object.fromEntries(
    Object.entries(items).map(([part, own]) => {
      const agreed = own.map((one) => ({ ...one, ...verdict?.items?.[one.key] }));
      return [part, [...agreed, ...list(verdict?.extra).filter((one) => one.part === part)]];
    }),
  );
}
