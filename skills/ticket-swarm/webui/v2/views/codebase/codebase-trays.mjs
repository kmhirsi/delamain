const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const linesIn = (areas) => areas.reduce((sum, area) => sum + area.files.reduce((acc, file) => acc + file.lines, 0), 0);

export function readsOf(snapshot, files) {
  return (snapshot.data ?? []).flatMap((kind) =>
    (kind.files ?? [])
      .filter((file) => files.has(file.path) && (file.readers ?? []).length > 0)
      .map((file) => ({ file: file.path, readers: file.readers })),
  );
}

const mostOf = (score) => [...score].toSorted(([a, x], [b, y]) => y - x || byName(a, b))[0]?.[0] ?? null;

function summed(scores) {
  const all = new Map();
  for (const [user, n] of scores.flatMap((score) => [...score])) {
    all.set(user, (all.get(user) ?? 0) + n);
  }
  return all;
}

function usersOfAsset(asset, snapshot) {
  const files = new Set(asset.areas.flatMap((area) => area.files.map((file) => file.path)));
  const partOfFile = new Map((snapshot.files ?? []).map((file) => [file.path, file.part]));
  return [
    ...(snapshot.uses ?? [])
      .filter((use) => files.has(use.file) && use.user !== asset.name)
      .map((use) => ({ file: use.file, users: (use.userFiles ?? []).map(() => use.user) })),
    ...readsOf(snapshot, files).map(({ file, readers }) => ({
      file,
      users: readers.map((reader) => partOfFile.get(reader)),
    })),
  ];
}

export function traysOf(assets, columns, snapshot) {
  const tierOf = new Map(columns.flatMap(({ tier, parts }) => parts.map((part) => [part.name, tier])));
  return assets.flatMap((asset) => {
    const links = usersOfAsset(asset, snapshot);
    const scored = asset.areas.map((area) => {
      const own = new Set(area.files.map((file) => file.path));
      const users = links.filter((link) => own.has(link.file)).flatMap((link) => link.users);
      return { area, score: summed(users.filter((user) => tierOf.has(user)).map((user) => new Map([[user, 1]]))) };
    });
    const home = mostOf(summed(scored.map((one) => one.score))) ?? columns.at(-1)?.parts.at(-1)?.name ?? null;
    const byTier = Map.groupBy(scored, ({ score }) => (score.size > 0 ? tierOf.get(mostOf(score)) : null));
    return [...byTier].map(([tier, list]) => {
      const inTier = [...summed(list.map((one) => one.score))].filter(([user]) => tierOf.get(user) === tier);
      const beside = mostOf(new Map(inTier)) ?? home;
      const areas = list.map(({ area }) => area);
      const idle = tier === null;
      const name = byTier.size > 1 ? `${asset.name} · ${idle ? 'no code' : beside}` : asset.name;
      return Object.assign({}, asset, { name, of: asset.name, beside, idle, areas, lines: linesIn(areas), names: [] });
    });
  });
}
