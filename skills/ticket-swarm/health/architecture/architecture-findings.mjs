import { healthConfig } from '../context/context.mjs';
import { THRESHOLDS } from '../quality/quality.mjs';
import { refOf, splitAccepted } from './architecture-accepted.mjs';
import { isDevFile } from './architecture-dev.mjs';
import { noteFindings } from './design-notes.mjs';
import { ALL_NAMES } from './architecture-uses.mjs';
import { TEST_NAME } from './map-reader.mjs';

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

function holds(spec, file) {
  return (
    spec === file.part ||
    spec === file.area ||
    globRegex(spec).test(file.path) ||
    (!/[*?]/u.test(spec) && file.path.startsWith(`${spec.replace(/\/$/u, '')}/`))
  );
}

const holdsAny = (specs, file) => [specs].flat().some((spec) => holds(spec, file));

const folderOf = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.');

const placeOf = (folder) => {
  if (/^skills\/[^/]+(\/|$)/u.test(folder) && !folder.includes('/fixtures')) {
    return folder.startsWith('skills/ticket-swarm') ? folder : 'skills/*';
  }
  const at = folder.indexOf('/fixtures');
  return at === -1 ? folder : folder.slice(0, at + '/fixtures'.length);
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (items) => items.join(', ');

const into = (groups, key, one) => {
  const held = groups.get(key);
  if (held) held.push(one);
  else groups.set(key, [one]);
};

function linksOf(snapshot) {
  if (Array.isArray(snapshot.links)) {
    return snapshot.links;
  }
  return (snapshot.uses ?? []).flatMap((use) =>
    (use.userFiles ?? []).map((file) => ({ file, target: use.file, names: use.names })),
  );
}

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
    return link.slice(0, 1).map((one) => [one.file, one.target]);
  });
  const names = [...ring, ring[0]].join(' → ');
  const said = closing.map(([file, target]) => `${file} imports ${target}`);
  return { names, closing: said, imports: closing, files: [...new Set(closing.flat())] };
}

export function structureFindings(snapshot, rules = [], glossary = []) {
  const files = snapshot.files ?? [];
  const byPath = new Map(files.map((file) => [file.path, file]));
  const links = linksOf(snapshot).filter((one) => byPath.has(one.file) && byPath.has(one.target));
  const interfaces = snapshot.interfaces ?? [];
  const uses = snapshot.uses ?? [];
  const out = [];
  const add = (id, severity, text, fileList, parts, place, brief = {}) =>
    out.push({
      id,
      kind: id.split(':')[0],
      lens: 'structure',
      severity,
      ...brief,
      text,
      files: [...new Set(fileList)],
      parts: [...new Set(parts)],
      place,
    });

  const ruled = links.filter((one) => !isDevFile(one.file));
  for (const rule of rules) {
    const broken = ruled.filter(
      (one) =>
        holds(rule.from, byPath.get(one.file)) &&
        holds(rule.deny, byPath.get(one.target)) &&
        !(rule.except && holdsAny(rule.except, byPath.get(one.target))) &&
        !(rule.exceptFrom && holdsAny(rule.exceptFrom, byPath.get(one.file))),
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
      {
        title: `${rule.from} must not use ${rule.deny}`,
        measure: plural(broken.length, 'import'),
        weight: broken.length,
        pairs: broken.map((one) => [one.file, one.target]),
      },
    );
  }

  const pairs = new Map();
  for (const use of uses.filter((one) => one.around)) {
    const key = `${use.user}\n${use.part}`;
    into(pairs, key, use);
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
      { title: `${user} → ${part}`, measure: plural(names.length, 'name'), weight: total, names },
    );
  }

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
      {
        title: face.part,
        measure: `${plural(face.reached.length, 'file')} used by ${plural(face.reliedOnBy.length, 'part')}`,
        weight: face.reached.length,
      },
    );
  }

  for (const face of interfaces.filter((one) => one.unused?.length > 0)) {
    add(
      `unused:${face.part}`,
      'warning',
      `The interface of ${face.part} offers ${list([...new Set(face.unused)])} and no part uses ${new Set(face.unused).size === 1 ? 'it' : 'them'}; it is smaller without.`,
      face.files,
      [face.part],
      face.part,
      {
        title: face.part,
        measure: plural(new Set(face.unused).size, 'name'),
        weight: new Set(face.unused).size,
        names: [...new Set(face.unused)],
      },
    );
  }

  const cycles = [];
  const graph = (key) => {
    const edges = new Map();
    for (const one of links.filter((link) => !TEST_NAME.test(link.file.split('/').at(-1)))) {
      const [from, to] = [key(byPath.get(one.file)), key(byPath.get(one.target))];
      if (from === null || to === null || from === to) {
        continue;
      }
      const row = edges.get(from) ?? new Map();
      into(row, to, one);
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
      one.kind === 'areas' ? one.ring[0].slice(one.ring[0].indexOf('/') + 1) : one.ring[0],
      { title: one.names, measure: plural(one.files.length, 'file'), weight: one.files.length, ring: one.imports },
    );
  }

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
        { title: name, measure: `uses ${parts.length} of ${others.length} parts`, weight: parts.length },
      );
    }
  }

  for (const area of snapshot.areas ?? []) {
    if (area.part === NOT_ON_THE_MAP) {
      continue;
    }
    const folders = new Set(area.files.map((file) => placeOf(folderOf(file))));
    if (folders.size >= 3) {
      add(
        `scattered:${area.part}/${area.name}`,
        'warning',
        `The area ${area.name} of ${area.part} has its files in ${folders.size} folders (${list([...folders])}).`,
        area.files,
        [area.part],
        area.name,
        { title: `${area.name} (${area.part})`, measure: plural(folders.size, 'folder'), weight: folders.size },
      );
    }
  }
  const byFolder = new Map();
  for (const file of files.filter((one) => one.part !== NOT_ON_THE_MAP)) {
    const folder = folderOf(file.path);
    const row = byFolder.get(folder) ?? new Map();
    into(row, file.area, file);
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
        held[0].path,
        { title: folder, measure: plural(rows.size, 'area'), weight: rows.size },
      );
    }
  }

  const unmapped = (snapshot.findings ?? []).filter(
    (one) => one.kind === 'not-on-the-map' || (one.lens === 'structure' && one.id.startsWith('map:')),
  );
  for (const found of unmapped) {
    const held = found.places ?? found.files;
    add(`map:${held[0]}`, 'warning', found.text, held, [NOT_ON_THE_MAP], NOT_ON_THE_MAP, {
      title: 'Files in no area of the map',
      measure: plural(held.length, 'file'),
      weight: held.length,
    });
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
          {
            title: `"${word}" in ${hits[0].name}${hits.length > 1 ? ` and ${hits.length - 1} more` : ''}`,
            measure: `say "${term}"`,
            weight: hits.length,
          },
        );
      }
    }
  }
  return out;
}

export function stateOf(part, findings) {
  const mine = findings.filter((one) => one.parts.includes(part));
  if (mine.some((one) => one.id.startsWith('rule:') && one.parts.includes(part))) {
    return STATES.rule;
  }
  if (mine.some((one) => one.id.startsWith('cycle:'))) {
    return STATES.cycle;
  }
  if (mine.some((one) => one.id.startsWith('around:') && one.parts[1] === part)) {
    return STATES.around;
  }
  if (mine.some((one) => one.id === `no-interface:${part}`)) {
    return STATES.none;
  }
  return STATES.clear;
}

export const rulesOf = (root) => {
  const rules = healthConfig(root).architecture?.rules;
  return Array.isArray(rules) ? rules.filter((rule) => rule?.from && rule?.deny) : [];
};

const NEEDS_WORK = new Set(['D', 'F']);
const OFTEN = 3;
const THIN_LINES = 8;
const TESTED = 0.7;

const SENTENCES = {
  'argument-count': 'a function takes too many arguments',
  'complex-logic': 'a condition is too complex',
  'file-lines': 'the file is too long',
  'method-complexity': 'a function is far too complex',
  'file-complexity': 'the file is too complex',
  'method-count': 'the file holds too many functions',
  'method-lines': 'a function is far too long',
  'nested-control-flow': 'the code is nested too deep',
  'return-statements': 'a function returns in too many places',
  'identical-code': 'a block of code is copied',
  'similar-code': 'a block of code is nearly copied',
};

const overBy = (issue) => issue.value / (issue.threshold ?? THRESHOLDS[issue.check] ?? 1);
const sentence = (row) => `${row.file}: ${worstIssue(row.issues)}.`;
const score = (row) => (row.churn ?? 0) * row.issues.length;
const baseOf = (file) => file.split('/').at(-1);
const make = (kind, severity, row, rank, text, measure) => ({
  kind,
  lens: 'quality',
  severity,
  title: baseOf(row.file),
  measure,
  weight: rank,
  text,
  issues: row.issues?.length ?? 0,
  places: [row.file],
  score: rank,
});

export function worstIssue(issues = []) {
  const worst = issues.toSorted((a, b) => overBy(b) - overBy(a))[0];
  if (!worst) {
    return '';
  }
  const text = SENTENCES[worst.check] ?? `a check fails (${worst.check})`;
  return worst.check === 'file-lines' || worst.check === 'file-complexity' ? text : `${text} (line ${worst.line})`;
}

const percent = (ratio) => `${Math.round(ratio * 100)}%`;

export function qualityFindings(snapshot, records = []) {
  const rows = records.at(-1)?.files ?? [];
  const needs = rows.filter((row) => NEEDS_WORK.has(row.grade) && (row.issues ?? []).length > 0);
  const first = needs.filter((row) => (row.churn ?? 0) >= OFTEN).toSorted((a, b) => score(b) - score(a));
  const firstFiles = new Set(first.map((row) => row.file));
  const out = first.map((row) =>
    make(
      'fix-first',
      'warning',
      row,
      score(row),
      `${sentence(row)} It changed ${row.churn} times in 90 days.`,
      `${plural(row.issues.length, 'issue')}, ${plural(row.churn, 'change')}`,
    ),
  );
  const rest = needs.filter((row) => !firstFiles.has(row.file)).toSorted((a, b) => b.issues.length - a.issues.length);
  out.push(
    ...rest.map((row) =>
      make('needs-work', 'warning', row, row.issues.length, sentence(row), plural(row.issues.length, 'issue')),
    ),
  );
  const thin = rows
    .filter((row) => row.coverage != null && row.coverage < TESTED)
    .filter((row) => needs.includes(row) || (row.churn ?? 0) >= OFTEN)
    .toSorted((a, b) => a.coverage - b.coverage);
  out.push(
    ...thin.map((row) => {
      const worst = worstIssue(row.issues ?? []);
      const text = `${row.file} has ${percent(row.coverage)} of its lines covered.${worst ? ` Worst issue: ${worst}.` : ''}`;
      return make('thinly-tested', 'warning', row, 1 - row.coverage, text, `${percent(row.coverage)} covered`);
    }),
  );
  out.push(...thinModules(snapshot).toSorted((a, b) => b.score - a.score));
  out.push(...unusedExports(snapshot).toSorted((a, b) => b.score - a.score));
  return out;
}

export function pairFindings(snapshot) {
  return (snapshot.pairs ?? []).map((pair) => ({
    id: `pair:${pair.a}|${pair.b}`,
    kind: 'pair',
    lens: 'structure',
    severity: 'info',
    title: `${baseOf(pair.a)} + ${baseOf(pair.b)}`,
    measure: plural(pair.shared, 'commit'),
    weight: pair.shared,
    text: `${pair.a} and ${pair.b} changed in the same ${pair.shared} commits (${percent(pair.shareOfLess)} of the commits of the one that changed less) and do not import each other.`,
    files: [pair.a, pair.b],
    parts: [],
    place: pair.a,
  }));
}

function thinModules(snapshot) {
  const lines = new Map((snapshot.files ?? []).map((file) => [file.path, file.lines]));
  const interfaces = new Set((snapshot.interfaces ?? []).flatMap((one) => one.files ?? []));
  const found = [];
  for (const one of snapshot.exports ?? []) {
    if (!(one.importers > 0) || !lines.has(one.file)) {
      continue;
    }
    const weight = (one.own ?? one.names.length) + (one.params ?? 0);
    const passOnly = (one.own ?? 0) === 0 && one.names.length > 0;
    if (passOnly && interfaces.has(one.file)) {
      continue;
    }
    const each = passOnly ? 0 : lines.get(one.file) / weight;
    if (passOnly || (weight > 0 && each < THIN_LINES)) {
      const text = passOnly
        ? `${one.file} only passes ${one.names.length} names on.`
        : `${one.file} adds ${weight} names and parameters in ${lines.get(one.file)} lines, and hides little.`;
      found.push({
        kind: 'thin-module',
        lens: 'quality',
        severity: 'info',
        title: baseOf(one.file),
        measure: passOnly ? 'only passes names on' : `${weight} names in ${plural(lines.get(one.file), 'line')}`,
        weight: -each,
        text,
        places: [one.file],
        score: -each,
      });
    }
  }
  return found;
}

function unusedExports(snapshot) {
  const taken = new Map();
  for (const link of snapshot.links ?? []) {
    const set = taken.get(link.target) ?? new Set();
    (link.names ?? []).forEach((name) => set.add(name));
    taken.set(link.target, set);
  }
  const found = [];
  for (const one of snapshot.exports ?? []) {
    const set = taken.get(one.file);
    if (!set || set.has(ALL_NAMES)) {
      continue;
    }
    const unused = one.names.filter((name) => !set.has(name));
    if (unused.length > 0) {
      const text = `${one.file} offers ${unused.length} names that no file takes: ${unused.join(', ')}.`;
      found.push({
        kind: 'unused-exports',
        lens: 'quality',
        severity: 'info',
        title: baseOf(one.file),
        measure: plural(unused.length, 'name'),
        weight: unused.length,
        names: unused,
        text,
        places: [one.file],
        score: unused.length,
      });
    }
  }
  return found;
}

const named = (found) => found.map((one) => Object.assign({ lens: 'structure', ref: refOf(one) }, one));

export function lensesOf(snapshot, { records = [], notes = [] } = {}) {
  const design = splitAccepted(noteFindings(notes, snapshot.files), snapshot.exceptions ?? []);
  const quality = splitAccepted(qualityFindings(snapshot, records), snapshot.exceptions ?? []);
  return {
    structure: named([...(snapshot.findings ?? []), ...design.open]),
    quality: named(quality.open),
    security: named(snapshot.security ?? []),
    accepted: named([...(snapshot.accepted ?? []), ...quality.accepted, ...design.accepted]),
  };
}

export const issuesIn = (files) => files.reduce((sum, row) => sum + (row.issues?.length ?? 0), 0);

export function architectureCounts(snapshot, quality) {
  const count = (prefix) => (snapshot.findings ?? []).filter((one) => one.id?.startsWith(prefix)).length;
  const interfaces = snapshot.interfaces ?? [];
  return {
    issues: issuesIn(quality?.files ?? []),
    ruleBreaks: count('rule:'),
    cycles: count('cycle:'),
    around: (snapshot.uses ?? []).filter((use) => use.around).length,
    noInterface: interfaces.filter((one) => !one.hasInterface && !one.top && (one.reliedOnBy ?? []).length > 0).length,
    noPath: (snapshot.stories ?? []).filter((story) => (story.steps ?? []).length === 0).length,
    hiddenPairs: (snapshot.pairs ?? []).length,
    thin: thinModules(snapshot).length,
  };
}
