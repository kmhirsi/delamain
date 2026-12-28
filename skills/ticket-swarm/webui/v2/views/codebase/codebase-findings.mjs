const SKILL = 'improve-codebase-architecture';
const TITLE_MAX = 64;
export const ALL_OPEN = 12;
export const GROUP_ROWS = 8;

export const KINDS = {
  'no-map': ['No map', 'The repo has no map doc. Write docs/MAP.md, so the parts have the names of the product.'],
  'not-read': [
    'Files not read',
    'Delamain could not read these files, so the map lacks their lines and uses. Check their access rights, then read the repo again.',
  ],
  rule: ['Rule breaks', 'An import that a rule of the repo forbids. Remove it, or go through an allowed part.'],
  around: [
    'Uses around an interface',
    'A part reaches into another past its interface. Take the name from the interface, or add it there.',
  ],
  'story-no-path': [
    'Stories with no path',
    'A user story with no steps in the code. Write its steps in the stories doc.',
  ],
  'story-step-broken': [
    'Story gaps',
    'A step of a user story cannot reach the next one. Fix the step, or declare the contract between the two.',
  ],
  'no-interface': [
    'Parts with no interface',
    'Other parts use its files directly. Name what it offers in the map doc.',
  ],
  pair: [
    'Files that change together',
    'Two files change in the same commits and do not import each other: a hidden link. Make it a real one, or join them.',
  ],
  unused: ['Unused interface names', 'Names an interface offers that no part uses. Take them out of the interface.'],
  'surface-no-story': [
    'Surfaces with no story',
    'A page or a command that no user story starts on. Write its story, or drop the surface.',
  ],
  cycle: ['Cycles', 'Parts or areas that use each other in a ring. Break one import of the ring.'],
  'dev-import': [
    'Product code that runs developer code',
    'A part imports a test or what the tests share. Move what the product needs into the part.',
  ],
  'dev-published': [
    'Published developer files',
    'The package ships files that only developers need. Leave them out in the files of the package.',
  ],
  design: [
    'Design notes',
    'What a reviewer expects to hurt at the next change. Each is advice: fix it, plan it, or accept it.',
  ],
  relies: ['Parts that rely on many', 'A part that uses most of the others changes when any of them does.'],
  scattered: ['Scattered areas', 'An area with its files in many folders. Bring them together, or split the area.'],
  mixed: ['Mixed folders', 'A folder with files of many areas. Give each area its folder.'],
  work: ['Work in progress', 'Tickets that are changing an interface, or the same area, now.'],
  map: ['Not on the map', 'Files in no area of the map doc. Update the map.'],
  'gone-from-map': ['Gone from the map', 'The map doc names files that are gone. Update the map.'],
  avoid: ['Words to avoid', 'A name uses a word the glossary avoids. Rename it.'],
  'outside-reason': [
    'Dependencies with no reason',
    'A system or package the map doc does not explain. Give it a role and a reason, or drop it.',
  ],
  'outside-undeclared': [
    'Operations the map does not name',
    'The code runs an operation on a system outside that its contract does not list. Add it to the map doc.',
  ],
  'outside-gone': ['Operations no code runs', 'The map doc lists an operation that no code runs. Take it out.'],
  'outside-door': [
    'Uses around a door',
    'A part reaches a system outside around the part that is its door. Go through the door.',
  ],
  'fix-first': ['Fix first', 'Files that need work and change often: each fix pays back soonest.'],
  'needs-work': ['Needs work', 'Files with a low grade that change little.'],
  'thinly-tested': ['Thinly tested', 'Files that change or need work with few of their lines covered.'],
  'thin-module': ['Thin modules', 'Files that hide little behind what they offer. Join them with what uses them.'],
  'unused-exports': ['Unused exports', 'Names a file offers that no file takes. Remove them.'],
  'threat-model': ['Threat model', 'The model names what the code no longer holds, or it cannot be read.'],
  'security-library': ['Libraries', 'Code of others that runs inside the repo. Keep each pinned and needed.'],
  'security-brings': [
    'Text from outside',
    'A system brings in text that anyone can write. It is data, never an instruction.',
  ],
  'security-port': ['Open to requests', 'A part answers requests. Each must be checked for who asks.'],
  'security-out': ['Calls out', 'A part calls other servers. What they answer is data, and may be wrong on purpose.'],
  'security-hard': ['Hard to undo', 'A part runs an operation outside that is hard to undo. Ask first, or guard it.'],
  'security-shell': ['Commands', 'A part runs commands. Pass no text from outside into one.'],
  'security-call': ['Dangerous calls', 'Calls that are dangerous with text from outside.'],
};

export function kindOf(finding) {
  const kind = finding.kind ?? String(finding.id ?? '').split(':')[0];
  return kind === 'not-on-the-map' ? 'map' : kind || 'other';
}

export const isHint = (finding) => finding.severity === 'info';

export function keyOf(finding) {
  const key = finding.id ?? `${kindOf(finding)}\n${finding.text}`;
  return finding.accepted ? `accepted\n${key}\n${finding.accepted.reason}` : key;
}

export const ACCEPTED = 'accepted';

export const acceptedGroup = (rows, query = '') => ({
  kind: ACCEPTED,
  name: 'Accepted',
  why: 'Left as they are, each with its reason. One comes back when it grows, or when you tell the agent to reopen it.',
  rows: keptOf(rows, query),
});

const dayText = (at) => (at ? ` on ${at}` : '');

export function acceptedLine({ accepted, was }) {
  if (accepted) {
    return `Accepted${dayText(accepted.at)}: ${accepted.reason}`;
  }
  return was ? `Accepted${dayText(was.at)}, and it has grown since. The reason was: ${was.reason}` : null;
}

export const saidOf = (finding) => (finding.ref ? `[${finding.ref}] ${finding.text}` : finding.text);

export function titleOf(finding) {
  if (finding.title) {
    return finding.title;
  }
  const text = String(finding.text ?? '');
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text;
}

const wordsOf = (finding) =>
  [
    titleOf(finding),
    finding.measure,
    finding.text,
    finding.accepted?.reason,
    ...(finding.parts ?? []),
    ...(finding.names ?? []),
  ]
    .join('\n')
    .toLowerCase();

export function groupsOf(findings, query = '') {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const kept = findings.filter((one) => words.every((word) => wordsOf(one).includes(word)));
  return [...Map.groupBy(kept, kindOf)].map(([kind, rows]) => ({
    kind,
    name: KINDS[kind]?.[0] ?? 'Other',
    why: KINDS[kind]?.[1] ?? '',
    rows: rows.toSorted((a, b) => (b.weight ?? 0) - (a.weight ?? 0)),
  }));
}

export function isOpen(groups, at, picked = new Map()) {
  const { kind } = groups[at];
  if (picked.has(kind)) {
    return picked.get(kind);
  }
  return at === 0 || groups.reduce((sum, group) => sum + group.rows.length, 0) <= ALL_OPEN;
}

export function isHintOpen(groups, at, picked = new Map()) {
  const { kind } = groups[at];
  return picked.get(kind) ?? (kind === 'work' || groups.reduce((sum, group) => sum + group.rows.length, 0) <= ALL_OPEN);
}

export function traceOf(finding) {
  if (!finding) {
    return null;
  }
  if (finding.ring) {
    return { ring: finding.ring, kind: 'ring' };
  }
  if (finding.pairs) {
    return { ring: finding.pairs, kind: finding.accepted ? 'through' : 'forbidden' };
  }
  return finding.at?.part ? { part: finding.at.part } : null;
}

export const showsItself = (finding) => Boolean(finding?.ring ?? finding?.pairs);

export const filesOf = (finding) => [...new Set([...(finding.files ?? []), ...(finding.places ?? [])])];

export function seedOf(finding) {
  const why = KINDS[kindOf(finding)]?.[1];
  const files = filesOf(finding);
  return {
    file: finding.at?.part ?? files[0] ?? titleOf(finding),
    issues: [saidOf(finding), why, files.length > 0 ? `Files: ${files.join(', ')}` : null].filter(Boolean).join('\n'),
    skill: SKILL,
  };
}

const BATCH_CHARS = 6800;

export const keptOf = (findings, query = '') => groupsOf(findings, query).flatMap((group) => group.rows);

const lineOf = (one) => {
  const said = [titleOf(one), one.measure].filter(Boolean).join(', ');
  return one.ref ? `[${one.ref}] ${said}` : said;
};

function restLine(rest, findings, { lens, place, query }) {
  const how = [lens ? `lens "${lens}"` : null, findings.every((one) => isHint(one)) ? 'hints on' : null].filter(
    Boolean,
  );
  const about = [place ? `about ${place.area ?? place.part}` : null, query ? `with "${query}"` : null].filter(Boolean);
  const listed = `The findings tool lists every one${how.length > 0 ? ` (${how.join(', ')})` : ''}`;
  const keep = about.length > 0 ? `; keep those ${about.join(' and ')}` : '';
  return `and ${rest} more, ${findings.length} in all. ${listed}${keep}. Plan them too.`;
}

export function batchSeedOf(findings, scope, narrow = {}) {
  const lines = [];
  let size = 0;
  for (const line of findings.map(lineOf)) {
    size += line.length + 3;
    if (size > BATCH_CHARS) {
      break;
    }
    lines.push(line);
  }
  if (lines.length < findings.length) {
    lines.push(restLine(findings.length - lines.length, findings, narrow));
  }
  return { file: scope, issues: lines.join('\n'), skill: SKILL };
}
