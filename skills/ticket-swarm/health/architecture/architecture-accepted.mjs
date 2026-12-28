export const ACCEPTED_DOC = 'docs/agents/accepted-findings.json';

const NAMED = new Set(['around', 'unused', 'unused-exports']);
const PLACED = new Set([
  'map',
  'gone-from-map',
  'dev-import',
  'outside-door',
  'outside-undeclared',
  'security-port',
  'security-out',
  'security-hard',
  'security-shell',
  'security-call',
]);
const SIZED = new Set(['relies', 'scattered', 'mixed', 'no-interface', 'fix-first', 'needs-work']);
const ALONE = new Set(['no-map', 'gone-from-map']);
const GRADED = new Set(['fix-first', 'needs-work']);

const kindOf = (finding) => finding.kind ?? String(finding.id ?? '').split(':')[0];
const pairText = ([file, target]) => `${file} imports ${target}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function refOf(finding) {
  if (finding.id) {
    return finding.id;
  }
  const kind = kindOf(finding);
  if (ALONE.has(kind)) {
    return kind;
  }
  if (finding.lens === 'quality') {
    return `${GRADED.has(kind) ? 'needs-work' : kind}:${finding.places[0]}`;
  }
  return [kind, finding.title, finding.measure].filter(Boolean).join(':');
}

function unitsOf(finding) {
  const kind = kindOf(finding);
  if (finding.pairs) {
    return finding.pairs.map(pairText);
  }
  if (NAMED.has(kind)) {
    return finding.names ?? [];
  }
  return PLACED.has(kind) ? (finding.places ?? finding.files ?? []) : null;
}

const sizeOf = (finding) => (SIZED.has(kindOf(finding)) ? (finding.issues ?? finding.weight ?? null) : null);

const isEntry = (one) => typeof one?.id === 'string' && typeof one.reason === 'string';

export function readAccepted(text) {
  if (text === null || text === undefined) {
    return { entries: [], note: null };
  }
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list) && list.every(isEntry)) {
      return { entries: list, note: null };
    }
  } catch {}
  return { entries: [], note: `No finding counts as accepted: ${ACCEPTED_DOC} cannot be read` };
}

export const acceptedText = (entries) => `${JSON.stringify(entries, null, 2)}\n`;

function narrowed(finding, pairs, partOf) {
  if (pairs.length === finding.pairs.length) {
    return finding;
  }
  const parts = [...new Set(pairs.map(([file]) => partOf.get(file)).filter(Boolean))];
  return {
    ...finding,
    text: `${finding.text.slice(0, finding.text.lastIndexOf(': '))}: ${pairs.map(pairText).join(', ')}.`,
    measure: plural(pairs.length, 'import'),
    weight: pairs.length,
    pairs,
    files: [...new Set(pairs.flat())],
    parts: parts.length > 0 ? parts : finding.parts,
    place: parts[0] ?? finding.place,
  };
}

const saidOf = ({ reason, at }) => ({ reason, at: at ?? null });

function splitPairs(finding, own, partOf) {
  const holder = (pair) => own.find((one) => Object.hasOwn(one.covers ?? {}, pairText(pair)));
  const held = Map.groupBy(finding.pairs, holder);
  const rest = held.get(undefined) ?? [];
  held.delete(undefined);
  return {
    open: rest.length > 0 ? [narrowed(finding, rest, partOf)] : [],
    accepted: [...held].map(([entry, pairs]) =>
      Object.assign({}, narrowed(finding, pairs, partOf), { accepted: saidOf(entry) }),
    ),
  };
}

function hasGrown(finding, entry) {
  const units = unitsOf(finding);
  if (units) {
    return units.some((unit) => !Object.hasOwn(entry.covers ?? {}, unit));
  }
  const size = sizeOf(finding);
  return size !== null && typeof entry.most === 'number' && size > entry.most;
}

export function splitAccepted(findings, entries, files = []) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const byId = Map.groupBy(entries, (one) => one.id);
  const open = [];
  const accepted = [];
  for (const finding of findings) {
    const own = byId.get(refOf(finding));
    if (!own) {
      open.push(finding);
    } else if (finding.pairs) {
      const split = splitPairs(finding, own, partOf);
      open.push(...split.open);
      accepted.push(...split.accepted);
    } else if (hasGrown(finding, own[0])) {
      open.push({ ...finding, was: saidOf(own[0]) });
    } else {
      accepted.push({ ...finding, accepted: saidOf(own[0]) });
    }
  }
  return { open, accepted };
}

const names = (file, only) => only.some((one) => file === one || file.endsWith(`/${one}`));

function without(entries, id, units) {
  return entries.flatMap((entry) => {
    if (entry.id !== id) {
      return [entry];
    }
    const covers = Object.keys(entry.covers ?? {}).filter((unit) => !units.includes(unit));
    return units.length > 0 && covers.length > 0
      ? [{ ...entry, covers: Object.fromEntries(covers.map((unit) => [unit, true])) }]
      : [];
  });
}

const problem = (text) => {
  throw new Error(text);
};

export function acceptIn(entries, finding, { reason, at, only = [] }) {
  const id = refOf(finding);
  if (typeof reason !== 'string' || !reason.trim()) {
    problem(`Give the reason why ${id} is accepted.`);
  }
  if (only.length > 0 && !finding.pairs) {
    problem(`${id} is accepted whole: only a rule break can be accepted for some of its files.`);
  }
  const pairs = finding.pairs?.filter((pair) => only.length === 0 || pair.some((file) => names(file, only)));
  if (pairs?.length === 0) {
    problem(`No import of ${id} has ${only.join(' or ')}.`);
  }
  const units = pairs ? pairs.map(pairText) : unitsOf(finding);
  const most = units ? null : sizeOf(finding);
  const entry = {
    id,
    reason: reason.trim().replaceAll(/\s+/gu, ' '),
    at,
    ...(units ? { covers: Object.fromEntries(units.map((unit) => [unit, true])) } : {}),
    ...(most === null ? {} : { most }),
  };
  return [...without(entries, id, pairs ? units : []), entry].toSorted((a, b) => a.id.localeCompare(b.id));
}

export function reopenIn(entries, id, { only = [] } = {}) {
  const own = entries.filter((one) => one.id === id);
  if (own.length === 0) {
    problem(`${id} is not accepted.`);
  }
  if (only.length === 0) {
    return entries.filter((one) => one.id !== id);
  }
  const units = own
    .flatMap((one) => Object.keys(one.covers ?? {}))
    .filter((unit) => unit.split(' imports ').some((file) => names(file, only)));
  return units.length > 0
    ? without(entries, id, units)
    : problem(`No accepted import of ${id} has ${only.join(' or ')}.`);
}
