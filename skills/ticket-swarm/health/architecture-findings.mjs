// The Structure findings of the architecture record that come from uses (SPEC 5.10), in the order of the spec. Each is
// a sentence that names the files. `health.architecture.rules` of `board.json` is a list of `{ from, deny, why }`.
// Each part gets one Structure state, the worst that applies.
import { healthConfig } from './context.mjs';

const NOT_ON_THE_MAP = 'Not on the map';

export const STATES = {
  rule: 'Breaks a rule',
  cycle: 'In a cycle',
  around: 'Used around its interface',
  none: 'No interface',
  clear: 'Clear contracts',
};

const globRegex = (glob) =>
  new RegExp(
    `^${glob
      .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
      .replace(/\*\*\//gu, '@@DIRS@@')
      .replace(/\*\*/gu, '@@ANY@@')
      .replace(/\*/gu, '[^/]*')
      .replace(/\?/gu, '[^/]')
      .replace(/@@DIRS@@/gu, '(?:.*/)?')
      .replace(/@@ANY@@/gu, '.*')}$`,
    'u',
  );

/** True when `spec` (a part, an area or a path glob) holds `file`. */
function holds(spec, file) {
  return (
    spec === file.part ||
    spec === file.area ||
    globRegex(spec).test(file.path) ||
    (!/[*?]/u.test(spec) && file.path.startsWith(`${spec.replace(/\/$/u, '')}/`))
  );
}

const folderOf = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (items) => items.join(', ');

/** The file-level imports between two files of the places: `{ file, target, names }`. */
function linksOf(snapshot) {
  if (Array.isArray(snapshot.links)) {
    return snapshot.links;
  }
  return (snapshot.uses ?? []).flatMap((use) =>
    (use.userFiles ?? []).map((file) => ({ file, target: use.file, names: use.names })),
  );
}

/** A cycle of `edges` (`Map<node, Map<node, link[]>>`): the ring of its first strongly connected component. */
function ringsOf(edges) {
  const rings = [];
  const seen = new Set();
  for (const start of edges.keys()) {
    if (seen.has(start)) {
      continue;
    }
    const ring = findRing(edges, start, start, [start], new Set([start]));
    if (ring) {
      ring.forEach((node) => seen.add(node));
      rings.push(ring);
    }
  }
  return rings;
}

function findRing(edges, start, at, path_, visiting) {
  for (const next of edges.get(at)?.keys() ?? []) {
    if (next === start) {
      return path_;
    }
    if (!visiting.has(next) && next > start) {
      visiting.add(next);
      const found = findRing(edges, start, next, [...path_, next], visiting);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function cycleFinding(kind, ring, edges) {
  const closing = ring.flatMap((node, at) => {
    const link = edges.get(node)?.get(ring[(at + 1) % ring.length]) ?? [];
    return link.slice(0, 1).map((one) => `${one.file} imports ${one.target}`);
  });
  const names = [...ring, ring[0]].join(' → ');
  const files = closing.flatMap((text) => text.split(' imports '));
  return { names, closing, files: [...new Set(files)] };
}

/**
 * The Structure findings that come from uses, in the order of the spec.
 * @param {object} snapshot the architecture snapshot
 * @param {Array<{ from: string, deny: string, why?: string }>} rules
 * @param {Array<{ term: string, avoid?: string[] }>} glossary
 * @returns {Array<{ id: string, lens: 'structure', severity: string, text: string, files: string[], parts: string[],
 *   place: string }>}
 */
export function structureFindings(snapshot, rules = [], glossary = []) {
  const files = snapshot.files ?? [];
  const byPath = new Map(files.map((file) => [file.path, file]));
  const links = linksOf(snapshot).filter((one) => byPath.has(one.file) && byPath.has(one.target));
  const interfaces = snapshot.interfaces ?? [];
  const uses = snapshot.uses ?? [];
  const out = [];
  const add = (id, severity, text, fileList, parts, place) =>
    out.push({
      id,
      lens: 'structure',
      severity,
      text,
      files: [...new Set(fileList)],
      parts: [...new Set(parts)],
      place,
    });

  // 1. Rule break
  for (const rule of rules) {
    const broken = links.filter(
      (one) => holds(rule.from, byPath.get(one.file)) && holds(rule.deny, byPath.get(one.target)),
    );
    if (broken.length === 0) {
      continue;
    }
    const why = rule.why ? ` (${rule.why})` : '';
    const imports = broken.map((one) => `${one.file} imports ${one.target}`);
    add(
      `rule:${rule.from}->${rule.deny}`,
      'error',
      `${rule.from} must not use ${rule.deny}${why}: ${list(imports)}.`,
      broken.flatMap((one) => [one.file, one.target]),
      broken.map((one) => byPath.get(one.file).part),
      byPath.get(broken[0].file).part,
    );
  }

  // 2. Use around an interface, one for each pair of parts
  const pairs = new Map();
  for (const use of uses.filter((one) => one.around)) {
    const key = `${use.user}\n${use.part}`;
    pairs.set(key, [...(pairs.get(key) ?? []), use]);
  }
  for (const group of pairs.values()) {
    const { user, part } = group[0];
    const names = [...new Set(group.flatMap((use) => use.names))].toSorted();
    const total = group.reduce((sum, use) => sum + use.uses, 0);
    add(
      `around:${user}->${part}`,
      'warning',
      `${user} takes ${list(names)} from ${list(group.map((use) => use.file))} in ${plural(total, 'place')}, around the interface of ${part}.`,
      group.flatMap((use) => use.userFiles.concat(use.file)),
      [user, part],
      part,
    );
  }

  // 5. No interface
  for (const face of interfaces.filter((one) => !one.hasInterface && !one.top && one.reached?.length > 0)) {
    const counted = face.reached.reduce(
      (sum, one) => sum + (typeof one.names === 'number' ? one.names : one.names.length),
      0,
    );
    add(
      `no-interface:${face.part}`,
      'warning',
      `${list(face.reliedOnBy)} use ${plural(face.reached.length, 'file')} of ${face.part} (${list(face.reached.map((one) => one.file))}, ${plural(counted, 'name')}), and ${face.part} names no interface.`,
      face.reached.map((one) => one.file),
      [face.part, ...face.reliedOnBy],
      face.part,
    );
  }

  // 7. Names offered and not used
  for (const face of interfaces.filter((one) => one.unused?.length > 0)) {
    add(
      `unused:${face.part}`,
      'warning',
      `The interface of ${face.part} offers ${list(face.unused)} and no part uses ${face.unused.length === 1 ? 'it' : 'them'}; it is smaller without.`,
      face.files,
      [face.part],
      face.part,
    );
  }

  // 9. Cycle, between parts and between areas of one part
  const cycles = [];
  const graph = (key) => {
    const edges = new Map();
    for (const one of links) {
      const [from, to] = [key(byPath.get(one.file)), key(byPath.get(one.target))];
      if (from === null || to === null || from === to) {
        continue;
      }
      const row = edges.get(from) ?? new Map();
      row.set(to, [...(row.get(to) ?? []), one]);
      edges.set(from, row);
    }
    return edges;
  };
  for (const [kind, key] of [
    ['parts', (file) => file.part],
    ['areas', (file) => `${file.part}/${file.area}`],
  ]) {
    const edges = graph(key);
    for (const ring of ringsOf(edges)) {
      const found = cycleFinding(kind, ring, edges);
      cycles.push({ kind, ring, ...found });
    }
  }
  const partRings = cycles.filter((one) => one.kind === 'parts');
  const areaRings = cycles.filter(
    (one) => one.kind === 'areas' && !partRings.some((p) => one.ring.every((a) => p.ring.includes(a.split('/')[0]))),
  );
  for (const one of [...partRings, ...areaRings]) {
    add(
      `cycle:${one.names}`,
      'warning',
      `${one.names} use each other in a ring: ${list(one.closing)}.`,
      one.files,
      one.ring.map((node) => node.split('/')[0]),
      one.ring[0],
    );
  }

  // 10. Relies on too much
  const partNames = (snapshot.parts ?? []).map((part) => part.name);
  const bases = new Set(interfaces.filter((one) => one.base).map((one) => one.part));
  for (const name of partNames) {
    const others = partNames.filter((other) => other !== name && !bases.has(other));
    const taken = uses.filter((use) => use.user === name && others.includes(use.part));
    const parts = [...new Set(taken.map((use) => use.part))];
    if (others.length > 0 && parts.length * 2 > others.length) {
      const names = new Set(taken.flatMap((use) => use.names.map((one) => `${use.part}\n${one}`))).size;
      add(
        `relies:${name}`,
        'warning',
        `${name} uses ${parts.length} of the other ${others.length} parts (${list(parts)}), the base not counted, and takes ${plural(names, 'name')}.`,
        taken.flatMap((use) => use.userFiles.concat(use.file)),
        [name, ...parts],
        name,
      );
    }
  }

  // 11. Scattered area
  for (const area of snapshot.areas ?? []) {
    if (area.part === NOT_ON_THE_MAP) {
      continue;
    }
    const folders = new Set(area.files.map(folderOf));
    if (folders.size >= 3) {
      add(
        `scattered:${area.part}/${area.name}`,
        'warning',
        `The area ${area.name} of ${area.part} has its files in ${folders.size} folders (${list([...folders])}).`,
        area.files,
        [area.part],
        area.name,
      );
    }
  }
  const byFolder = new Map();
  for (const file of files.filter((one) => one.part !== NOT_ON_THE_MAP)) {
    const folder = folderOf(file.path);
    const row = byFolder.get(folder) ?? new Map();
    row.set(file.area, [...(row.get(file.area) ?? []), file]);
    byFolder.set(folder, row);
  }
  for (const [folder, rows] of byFolder) {
    if (rows.size >= 3) {
      const held = [...rows.values()].flat();
      add(
        `mixed:${folder}`,
        'warning',
        `The folder ${folder} holds files of ${rows.size} areas (${list([...rows.keys()])}).`,
        held.map((file) => file.path),
        held.map((file) => file.part),
        folder,
      );
    }
  }

  // 13. Files not on the map, and avoided words
  // A snapshot of architectureOf already holds them as structure findings, in place of the map findings.
  const unmapped = (snapshot.findings ?? []).filter(
    (one) => one.kind === 'not-on-the-map' || (one.lens === 'structure' && one.id.startsWith('map:')),
  );
  for (const found of unmapped) {
    const held = found.places ?? found.files;
    add(`map:${held[0]}`, 'warning', found.text, held, [NOT_ON_THE_MAP], NOT_ON_THE_MAP);
  }
  const named = [
    ...(snapshot.parts ?? []).map((part) => ({
      name: part.name,
      part: part.name,
      held: files.filter((file) => file.part === part.name).map((file) => file.path),
    })),
    ...(snapshot.areas ?? []).map((area) => ({ name: area.name, part: area.part, held: area.files ?? [] })),
  ];
  for (const { term, avoid = [] } of glossary) {
    for (const word of avoid) {
      const re = new RegExp(
        `(?:^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:$|[^\\p{L}\\p{N}])`,
        'iu',
      );
      const hits = named.filter((one) => re.test(one.name));
      if (hits.length > 0) {
        add(
          `avoid:${term}:${word}`,
          'warning',
          `${list(hits.map((one) => one.name))} use${hits.length === 1 ? 's' : ''} "${word}", a word the glossary avoids: say "${term}".`,
          hits.flatMap((one) => one.held),
          hits.map((one) => one.part),
          hits[0].part,
        );
      }
    }
  }
  return out;
}

/** The state of each part, the worst that applies. */
export function stateOf(part, findings, snapshot) {
  const mine = findings.filter((one) => one.parts.includes(part));
  const face = (snapshot.interfaces ?? []).find((one) => one.part === part);
  if (mine.some((one) => one.id.startsWith('rule:') && one.parts.includes(part))) {
    return STATES.rule;
  }
  if (mine.some((one) => one.id.startsWith('cycle:'))) {
    return STATES.cycle;
  }
  if (mine.some((one) => one.id.startsWith('around:') && one.parts[1] === part)) {
    return STATES.around;
  }
  if (face && !face.hasInterface && !face.top && face.reached?.length > 0) {
    return STATES.none;
  }
  return STATES.clear;
}

/** The rules of `board.json` of `root`. */
export const rulesOf = (root) => {
  const rules = healthConfig(root).architecture?.rules;
  return Array.isArray(rules) ? rules.filter((rule) => rule?.from && rule?.deny) : [];
};
