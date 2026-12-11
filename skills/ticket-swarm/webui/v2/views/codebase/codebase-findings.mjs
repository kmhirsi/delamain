// The findings list of the Codebase view (SPEC 5.10, To look at): the findings of a lens as groups by kind of
// problem, each row short, and the seed of a fix. Pure: the view draws what this returns.

const SKILL = 'improve-codebase-architecture';
/** The longest title of a finding that has none of its own. */
const TITLE_MAX = 64;
/** With at most this many rows, every group is open. */
export const ALL_OPEN = 12;
/** The rows of a group that show before **Show more**. */
export const GROUP_ROWS = 8;

/** Each kind of finding: the name of its group, and in one line what it is and how it is fixed. */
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

/** The kind of a finding: its own, or the head of its id. `not-on-the-map` is `map`. */
export function kindOf(finding) {
  const kind = finding.kind ?? String(finding.id ?? '').split(':')[0];
  return kind === 'not-on-the-map' ? 'map' : kind || 'other';
}

/** A key of the finding that stays the same from one draw of the list to the next. */
export const keyOf = (finding) => finding.id ?? `${kindOf(finding)}\n${finding.text}`;

/** The short title of a finding: its own, or the head of its sentence. */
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

/**
 * The findings as groups by kind, in the order the kinds first come in `findings` (that of the spec), each with its
 * rows by weight, the heaviest first. `query` keeps the rows that hold each of its words.
 * @param {object[]} findings those of `findingsOf` of the lens
 * @param {string} [query]
 * @returns {Array<{ kind: string, name: string, why: string, rows: object[] }>}
 */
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

/** Whether the group at `at` is open: as `picked` says, else all of a short list and the first of a long one. */
export function isOpen(groups, at, picked = new Map()) {
  const { kind } = groups[at];
  if (picked.has(kind)) {
    return picked.get(kind);
  }
  return at === 0 || groups.reduce((sum, group) => sum + group.rows.length, 0) <= ALL_OPEN;
}

/** The files a finding is about, each once. */
export const filesOf = (finding) => [...new Set([...(finding.files ?? []), ...(finding.places ?? [])])];

/**
 * The seed of a fix of the finding, for the Plan view and for an agent: the place, the issue with what its kind
 * asks for, and the skill.
 * @returns {{ file: string, issues: string, skill: string }}
 */
export function seedOf(finding) {
  const why = KINDS[kindOf(finding)]?.[1];
  const files = filesOf(finding);
  return {
    file: finding.at?.part ?? files[0] ?? titleOf(finding),
    issues: [finding.text, why, files.length > 0 ? `Files: ${files.join(', ')}` : null].filter(Boolean).join('\n'),
    skill: SKILL,
  };
}
