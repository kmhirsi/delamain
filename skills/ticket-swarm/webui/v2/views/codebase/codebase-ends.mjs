import { pinsOf as outsidePins, usedBy } from './codebase-outside.mjs';
import { readsOf } from './codebase-trays.mjs';

function brokenOf(findings) {
  const pairs = new Set();
  for (const finding of (findings ?? []).filter((one) => String(one.id ?? '').startsWith('rule:'))) {
    const files = finding.files ?? [];
    const own = finding.pairs ?? files.flatMap((from) => files.map((to) => [from, to]));
    own.forEach(([from, to]) => pairs.add(`${from}\n${to}`));
  }
  return pairs;
}

function plainKind(use) {
  if (use.around) {
    return 'around';
  }
  return use.noInterface ? 'no-interface' : 'through';
}

function kindsOf(use, broken) {
  const users = use.userFiles ?? [];
  const bad = users.filter((file) => broken.has(`${file}\n${use.file}`));
  if (bad.length === 0) {
    return [{ kind: plainKind(use), use }];
  }
  if (bad.length === users.length) {
    return [{ kind: 'forbidden', use }];
  }
  const good = users.filter((file) => !bad.includes(file));
  const share = Math.max(bad.length, Math.round(((use.uses ?? 0) * bad.length) / users.length));
  return [
    { kind: 'forbidden', use: { ...use, userFiles: bad, uses: share } },
    { kind: plainKind(use), use: { ...use, userFiles: good, uses: Math.max(good.length, (use.uses ?? 0) - share) } },
  ];
}

const ALL_NAMES = 'all names';

const nameAt = (names, name, file) => {
  const at = names.findIndex((one) => one.name === name && one.file === file);
  return at >= 0 ? at : names.findIndex((one) => one.name === name);
};

function tagsOf(to, names, file) {
  const tags = [];
  for (const name of names) {
    const at = name === ALL_NAMES ? to.names.findIndex((one) => one.file === file) : nameAt(to.names, name, file);
    if (at >= 0 && !tags.some((one) => one.tag === at)) {
      tags.push({ name: to.names[at].name, tag: at });
    }
  }
  return tags;
}

function boxesOf(parts) {
  const ofFile = new Map(
    parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => [file.path, part]))),
  );
  const ofName = new Map(parts.filter((part) => !part.asset).map((part) => [part.name, part]));
  const split = (name, files) =>
    ofName.has(name)
      ? [[ofName.get(name), files]]
      : [...Map.groupBy(files, (file) => ofFile.get(file))].filter(([part]) => part);
  return { ofFile, split };
}

function usesEnds(snapshot, boxes) {
  const broken = brokenOf(snapshot.findings);
  const ends = [];
  for (const whole of snapshot.uses ?? []) {
    const to = boxes.ofFile.get(whole.file);
    if (!to || to.base) {
      continue;
    }
    for (const { kind, use } of kindsOf(whole, broken)) {
      for (const [from, userFiles] of boxes.split(use.user, use.userFiles ?? [])) {
        const all = userFiles.length === (use.userFiles ?? []).length;
        const own = all ? use : { ...use, userFiles, uses: userFiles.length };
        const tagged = kind === 'through' || kind === 'forbidden' ? tagsOf(to, use.names ?? [], use.file) : [];
        const tags = tagged.length > 0 ? tagged : [{ name: null, tag: -1 }];
        if (from !== to) {
          ends.push(tags.map(({ name, tag }) => ({ use: own, from: from.name, to: to.name, kind, name, tag })));
        }
      }
    }
  }
  return ends;
}

function readEnds(snapshot, parts, boxes) {
  const assets = parts.filter((part) => part.asset).flatMap((part) => part.areas.flatMap((area) => area.files));
  return readsOf(snapshot, new Set(assets.map((file) => file.path))).flatMap(({ file, readers }) =>
    [...Map.groupBy(readers, (reader) => boxes.ofFile.get(reader))]
      .filter(([from]) => from && !from.asset && !from.support)
      .map(([from, userFiles]) => [
        {
          use: { file, names: [], uses: userFiles.length, userFiles },
          from: from.name,
          to: boxes.ofFile.get(file).name,
          kind: 'read',
          name: null,
          tag: -1,
        },
      ]),
  );
}

function outsideEnds(snapshot, boxes) {
  return (snapshot.outside ?? [])
    .filter((one) => one.kind !== 'library')
    .flatMap((system) => {
      const pins = outsidePins(system);
      return (system.users ?? [])
        .flatMap((user) => boxes.split(user.part, user.files ?? []))
        .map(([part, userFiles]) => {
          const end = { from: part.name, to: system.name, kind: 'outside' };
          const used = usedBy(system, userFiles);
          if (used.length === 0) {
            const use = { file: null, names: [], uses: Math.max(1, userFiles.length), userFiles };
            return [{ ...end, use, name: null, tag: -1 }];
          }
          return used.map((name) => {
            const own = userFiles.filter((file) => pins.find((pin) => pin.name === name).files.includes(file));
            const use = { file: null, names: [name], uses: own.length, userFiles: own };
            return Object.assign({ use, name, tag: pins.findIndex((pin) => pin.name === name) }, end);
          });
        });
    });
}

export function endsOf(snapshot, parts) {
  const boxes = boxesOf(parts);
  return [...usesEnds(snapshot, boxes), ...readEnds(snapshot, parts, boxes), ...outsideEnds(snapshot, boxes)].flatMap(
    (list, id) => list.map((end) => Object.assign({ id }, end)),
  );
}
