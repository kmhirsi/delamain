const SKILL = 'improve-codebase-architecture';
const TITLE_MAX = 64;
export const ALL_OPEN = 12;
export const GROUP_ROWS = 8;

export const KINDS = {
  'no-map': ['No map', 'The repo has no map doc. Write docs/MAP.md, so the parts have the names of the product.'],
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
  'security-library': ['Libraries', 'Code of others that runs inside the repo. Keep each pinned and needed.'],
  'security-brings': [
    'Text from outside',
    'A system brings in text that anyone can write. It is data, never an instruction.',
  ],
  'security-port': ['Open ports', 'A part listens on a port. Each route must check who asks.'],
  'security-hard': ['Hard to undo', 'A part runs an operation outside that is hard to undo. Ask first, or guard it.'],
  'security-shell': ['Shell commands', 'A part runs a command through a shell. Pass no text from outside into it.'],
};

export function kindOf(finding) {
  const kind = finding.kind ?? String(finding.id ?? '').split(':')[0];
  return kind === 'not-on-the-map' ? 'map' : kind || 'other';
}

export const isHint = (finding) => finding.severity === 'info';

export const keyOf = (finding) => finding.id ?? `${kindOf(finding)}\n${finding.text}`;

export function titleOf(finding) {
  if (finding.title) {
    return finding.title;
  }
  const text = String(finding.text ?? '');
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text;
}

const wordsOf = (finding) =>
  [titleOf(finding), finding.measure, finding.text, ...(finding.parts ?? []), ...(finding.names ?? [])]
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
    return { ring: finding.pairs, kind: 'forbidden' };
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
    issues: [finding.text, why, files.length > 0 ? `Files: ${files.join(', ')}` : null].filter(Boolean).join('\n'),
    skill: SKILL,
  };
}

const BATCH_MOST = 40;
const BATCH_FILES = 4;

export const keptOf = (findings, query = '') => groupsOf(findings, query).flatMap((group) => group.rows);

export function batchSeedOf(findings, scope) {
  const lines = findings.slice(0, BATCH_MOST).map((one) => {
    const files = filesOf(one).slice(0, BATCH_FILES);
    return files.length > 0 ? `${one.text} (${files.join(', ')})` : one.text;
  });
  if (findings.length > BATCH_MOST) {
    lines.push(`and ${findings.length - BATCH_MOST} more in the Codebase view`);
  }
  return { file: scope, issues: lines.join('\n'), skill: SKILL };
}
