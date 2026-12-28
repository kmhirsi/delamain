import { createHash } from 'node:crypto';

export const THREAT_DOC = 'docs/agents/threat-model.json';
export const STATES = ['open', 'accepted', 'guarded'];
export const PROOFS = {
  tested: 'Tested',
  attacked: 'Attacked',
  verified: 'Verified by a person',
  proven: 'Proven',
};

const ID = /^[a-z\d]+(?:-[a-z\d]+)*$/u;
const FIELDS = {
  model: ['confirmed', 'actors', 'assets', 'threats'],
  confirmed: ['at', 'model'],
  actors: ['id', 'name', 'does', 'holds'],
  assets: ['id', 'name', 'does'],
  threat: ['id', 'title', 'from', 'to', 'state', 'in', 'guard', 'why', 'accepted', 'acceptedAt', 'proof'],
  place: ['file', 'line', 'text'],
  proof: ['kind', 'file', 'line', 'text', 'at', 'hash'],
};

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const listOf = (value) => (Array.isArray(value) ? value : []);
const listed = (names) => `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;

function lineOf(text, error) {
  const at = Number(/position (?<at>\d+)/u.exec(error.message)?.groups.at ?? text.length);
  return text.slice(0, at).split('\n').length;
}

function strangers(value, kind, where) {
  return Object.keys(value)
    .filter((key) => !FIELDS[kind].includes(key))
    .map((key) => `${where} has a field "${key}" that is not known. The fields are ${FIELDS[kind].join(', ')}.`);
}

const missing = (value, keys, where) =>
  keys.filter((key) => !isText(value[key])).map((key) => `${where} needs a "${key}".`);

function idErrors(list, name) {
  const seen = new Set();
  return list.flatMap((one, at) => {
    if (!isObject(one)) {
      return [`Entry ${at + 1} of "${name}" must be an object.`];
    }
    if (!isText(one.id) || !ID.test(one.id)) {
      return [`Entry ${at + 1} of "${name}" needs an "id" of small letters, digits and dashes.`];
    }
    const twice = seen.has(one.id);
    seen.add(one.id);
    return twice ? [`"${name}" has two entries with the id "${one.id}".`] : [];
  });
}

function sideErrors(list, name) {
  return list.filter(isObject).flatMap((one) => {
    const where = `"${one.id}" in "${name}"`;
    return missing(one, ['name'], where).concat(strangers(one, name, where));
  });
}

const placeIn = ({ file, line, text }) => ({ file, line, text });

function placeErrors(place, where) {
  if (!isObject(place) || !isText(place.file)) {
    return [`${where} needs a "file".`];
  }
  const bad = place.line !== undefined && !(Number.isInteger(place.line) && place.line > 0);
  return [
    ...(bad ? [`${where} has a "line" that is no line number: ${JSON.stringify(place.line)}.`] : []),
    ...(place.text !== undefined && !isText(place.text) ? [`${where} has an empty "text".`] : []),
    ...strangers(place, 'place', where),
  ];
}

function proofErrors(proof, where) {
  const name = `A proof of ${where}`;
  if (!isObject(proof) || !Object.hasOwn(PROOFS, proof.kind)) {
    return [`${name} needs a "kind": ${listed(Object.keys(PROOFS))}.`];
  }
  if (proof.kind === 'verified' && !['file', 'at', 'hash'].every((key) => isText(proof[key]))) {
    return [`${name} is of the kind "verified", which only the button "I checked it" writes.`];
  }
  return [
    ...(isText(proof.file) ? placeErrors(placeIn(proof), name) : [`${name} needs the "file" that shows it.`]),
    ...strangers(proof, 'proof', name),
  ];
}

function threatErrors(threat, actors, assets) {
  const where = `Threat "${threat.id}"`;
  const ways = listOf(threat.in);
  const held = threat.state === 'guarded';
  return [
    ...missing(threat, ['title', 'why'], where),
    ...(actors.has(threat.from) ? [] : [`${where} comes "from" ${JSON.stringify(threat.from)}, which is no actor.`]),
    ...(assets.has(threat.to) ? [] : [`${where} goes "to" ${JSON.stringify(threat.to)}, which is no asset.`]),
    ...(STATES.includes(threat.state) ? [] : [`${where} needs a "state": ${listed(STATES)}.`]),
    ...(ways.length > 0 ? [] : [`${where} needs at least one way "in", each with a "file".`]),
    ...ways.flatMap((place) => placeErrors(place, `A way in of threat "${threat.id}"`)),
    ...(threat.guard ? placeErrors(threat.guard, `The guard of threat "${threat.id}"`) : []),
    ...(held && !threat.guard ? [`${where} is guarded and names no "guard".`] : []),
    ...(threat.state === 'accepted' && !isText(threat.accepted)
      ? [`${where} is accepted and gives no reason in "accepted".`]
      : []),
    ...(threat.state !== 'accepted' && threat.accepted
      ? [`${where} gives a reason in "accepted" and is not accepted.`]
      : []),
    ...listOf(threat.proof).flatMap((proof) => proofErrors(proof, `threat "${threat.id}"`)),
    ...strangers(threat, 'threat', where),
  ];
}

function confirmedErrors(confirmed) {
  if (confirmed === null || confirmed === undefined) {
    return [];
  }
  return isObject(confirmed) && isText(confirmed.at) && isText(confirmed.model)
    ? strangers(confirmed, 'confirmed', '"confirmed"')
    : ['"confirmed" is written by the Confirm button: set it to null.'];
}

function errorsOf(model) {
  if (!isObject(model)) {
    return ['The file must hold one object with "actors", "assets" and "threats".'];
  }
  const lists = ['actors', 'assets', 'threats'];
  const notLists = lists.filter((name) => !Array.isArray(model[name]));
  if (notLists.length > 0) {
    return notLists.map((name) => `"${name}" must be a list.`);
  }
  const { actors, assets, threats } = model;
  const ids = (list) => new Set(list.filter(isObject).map((one) => one.id));
  const known = [ids(actors), ids(assets)];
  const both = [...known[0]].filter((id) => known[1].has(id));
  return [
    ...lists.flatMap((name) => idErrors(model[name], name)),
    ...both.map((id) => `"${id}" is the id of an actor and of an asset: give each its own.`),
    ...sideErrors(actors, 'actors'),
    ...sideErrors(assets, 'assets'),
    ...threats.filter(isObject).flatMap((threat) => threatErrors(threat, ...known)),
    ...confirmedErrors(model.confirmed),
    ...strangers(model, 'model', 'The file'),
  ];
}

const withoutLine = ({ file, text }) => ({ file, text });

export function digestOf({ actors, assets, threats }) {
  const said = threats.map((threat) => ({
    ...Object.fromEntries(FIELDS.threat.map((key) => [key, threat[key]])),
    in: threat.in.map(withoutLine),
    guard: threat.guard ? withoutLine(threat.guard) : null,
    proof: threat.proof?.map((one) => ({ ...one, line: undefined })),
  }));
  const sides = [actors, assets].map((list) => list.map(({ id, name, does, holds }) => ({ id, name, does, holds })));
  return createHash('sha256')
    .update(JSON.stringify([...sides, said]))
    .digest('hex')
    .slice(0, 16);
}

export function parseThreats(text) {
  let model;
  try {
    model = JSON.parse(text);
  } catch (error) {
    return { errors: [`${THREAT_DOC} is no JSON, line ${lineOf(text, error)}: ${error.message}`] };
  }
  return { model, errors: errorsOf(model) };
}

const squeezed = (text) => text.replaceAll(/\s+/gu, ' ').trim();

function nearest(lines, quote, from) {
  const hits = lines.flatMap((line, at) => (squeezed(line).includes(quote) ? [at + 1] : []));
  return hits.toSorted((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)[0] ?? null;
}

export function placed({ file, line = null, text = null }, { has, textOf }) {
  if (!has(file)) {
    return { file, line: null, problem: `${file} is gone.` };
  }
  const body = line === null && text === null ? null : textOf(file);
  if (body === null || body === undefined) {
    return { file, line };
  }
  const lines = body.split(/\r?\n/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (text !== null) {
    const found = nearest(lines, squeezed(text), line ?? 1);
    return found === null
      ? { file, line: null, problem: `${file} no longer has the line "${squeezed(text)}".` }
      : { file, line: found };
  }
  return line > lines.length
    ? { file, line: null, problem: `${file} has ${lines.length} lines, and the model names line ${line}.` }
    : { file, line };
}

export const hashOf = (text) =>
  createHash('sha256').update(text.replaceAll('\r\n', '\n').trimEnd()).digest('hex').slice(0, 16);

const isSame = (body, hash) => typeof body === 'string' && hashOf(body) === hash;

function proofAt(proof, guard, tree) {
  const { file } = proof;
  const kind = proof.kind === 'attacked' ? 'tested' : proof.kind;
  const said = { kind, name: PROOFS[kind], file, line: null, problem: null };
  if (kind !== 'verified') {
    return { ...said, ...placed(placeIn(proof), tree) };
  }
  const held = guard?.file === file && tree.has(file) && isSame(tree.textOf(file), proof.hash);
  return { ...said, line: guard?.line ?? null, at: proof.at, dropped: !held };
}

function threatAt(threat, tree) {
  const ways = threat.in.map((place) => placed(place, tree));
  const guard = threat.guard ? placed(threat.guard, tree) : null;
  const proof = listOf(threat.proof).map((one) => proofAt(one, guard, tree));
  const lost = threat.state === 'guarded' && Boolean(guard.problem);
  return {
    id: threat.id,
    title: threat.title,
    from: threat.from,
    to: threat.to,
    state: lost ? 'open' : threat.state,
    ...(lost ? { was: 'guarded' } : {}),
    in: ways,
    guard,
    why: threat.why,
    accepted: threat.accepted ?? null,
    acceptedAt: threat.acceptedAt ?? null,
    proof,
    problems: [
      ...ways.filter((one) => one.problem).map((one) => `Way in: ${one.problem}`),
      ...(guard?.problem ? [`Guard: ${guard.problem}`] : []),
      ...proof.filter((one) => one.problem).map((one) => `Proof: ${one.problem}`),
    ],
  };
}

function stateOf(confirmed, digest) {
  if (!confirmed) {
    return 'draft';
  }
  return confirmed.model === digest ? 'confirmed' : 'changed';
}

const EMPTY = { actors: [], assets: [], threats: [], problems: [], digest: null, confirmedAt: null };

export function readThreats(text, tree) {
  if (text === null || text === undefined) {
    return { state: 'none', ...EMPTY };
  }
  const { model, errors } = parseThreats(text);
  if (errors.length > 0) {
    return { state: 'broken', ...EMPTY, problems: errors.map((said) => ({ threat: null, text: said })) };
  }
  const threats = model.threats.map((threat) => threatAt(threat, tree));
  const digest = digestOf(model);
  return {
    state: stateOf(model.confirmed, digest),
    actors: model.actors,
    assets: model.assets,
    threats,
    problems: threats.flatMap((one) => one.problems.map((said) => ({ threat: one.id, text: said }))),
    digest,
    confirmedAt: model.confirmed?.at ?? null,
  };
}

export function threatFindings({ state, problems, threats }) {
  if (problems.length === 0) {
    return [];
  }
  const count = `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}`;
  const titles = new Map(threats.map((one) => [one.id, one.title]));
  const said = problems
    .map((one) => (titles.has(one.threat) ? `${titles.get(one.threat)}: ${one.text}` : one.text))
    .join(' ');
  return [
    {
      id: 'threat-model',
      kind: 'threat-model',
      lens: 'security',
      title: state === 'broken' ? 'The threat model cannot be read' : 'The threat model no longer fits the code',
      measure: count,
      weight: problems.length,
      severity: 'warning',
      text: `${THREAT_DOC}: ${said}`,
      places: [THREAT_DOC],
    },
  ];
}

export const written = ({ confirmed, actors, assets, threats }) =>
  `${JSON.stringify({ confirmed: confirmed ?? null, actors, assets, threats }, null, 2)}\n`;

export class ThreatError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function confirmedText(text, { digest, drop = [], at }) {
  const { model, errors } = parseThreats(text);
  if (errors.length > 0) {
    throw new ThreatError(409, `${THREAT_DOC} is broken. Mend it first: ${errors[0]}`);
  }
  if (digestOf(model) !== digest) {
    throw new ThreatError(409, 'The threat model changed since you read it. Read it again, then confirm.');
  }
  const kept = (list) => list.filter((one) => !drop.includes(one.id));
  const next = {
    actors: kept(model.actors),
    assets: kept(model.assets),
    threats: model.threats.filter((one) => ![one.from, one.to, `#${one.id}`].some((id) => drop.includes(id))),
  };
  return written({ confirmed: { at, model: digestOf(next) }, ...next });
}
