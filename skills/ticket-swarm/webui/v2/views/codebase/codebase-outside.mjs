// What a system outside the repo is there for, on the map of the Codebase view (SPEC 5.10): its roles and whether its
// contract is clear. Pure: no DOM.

/** The roles of a dependency, each with its name. */
export const ROLES = [
  ['product', 'Product'],
  ['storage', 'Storage'],
  ['agents', 'Agents'],
  ['testing', 'Testing'],
  ['checks', 'Checks'],
];

const known = (role) => ROLES.find(([id]) => id === role);

/** The names of the known roles of a system: `Product, Storage`. */
export const roleNames = (system) =>
  (system?.roles ?? [])
    .map((role) => known(role)?.[1])
    .filter(Boolean)
    .join(', ');

/**
 * The state of the contract of a system: `clear`, `open` with what is missing, or null for a record that has none
 * (one made before the contracts were).
 * @returns {{ clear: boolean, tone: 'good' | 'warn', word: string, missing: string[] } | null}
 */
export function contractOf(system) {
  const contract = system?.contract;
  if (!contract) {
    return null;
  }
  const missing = contract.missing ?? [];
  return contract.clear
    ? { clear: true, tone: 'good', word: 'Clear contract', missing }
    : { clear: false, tone: 'warn', word: 'No clear contract', missing };
}

/** What the box of a system says under what it is: its roles and who reaches it. */
export function usedText(system) {
  const users = (system?.users ?? []).length;
  const reach = users === 0 ? 'no code imports it' : `${users} ${users === 1 ? 'part uses' : 'parts use'} it`;
  const roles = roleNames(system);
  return roles ? `${roles} · ${reach}` : `${reach[0].toUpperCase()}${reach.slice(1)}`;
}

/** The kinds of operation of the interface of a system, in the order they are listed, each with its words. */
export const KINDS = [
  ['read', 'Reads', 'read', ''],
  ['change', 'Changes', 'change', ''],
  ['hard', 'Hard to undo', 'hard to undo', 'bad'],
  ['import', 'Takes', 'taken', ''],
  [null, 'Not in the map doc', 'not in the map doc', 'warn'],
];

/** The operations of `system` that the code runs, by kind: what of the system the repo depends on. */
const usedOf = (system) =>
  KINDS.map(([kind, title, word, tone]) => ({
    title,
    word,
    tone,
    names: (system?.operations ?? []).filter((one) => one.kind === kind && one.files.length > 0).map((one) => one.name),
  })).filter((one) => one.names.length > 0);

/** How the code reaches a system: its commands, then its packages. */
export const reachOf = (system) => [...(system?.commands ?? []), ...(system?.packages ?? [])].join(', ');

/** The interface of a system in one line: `gh · 11 read · 13 change · 2 hard to undo`. */
export function interfaceText(system) {
  const used = usedOf(system).map((one) => `${one.names.length} ${one.word}`);
  const how = reachOf(system);
  if (used.length === 0) {
    return how
      ? `${how} · no interface: what the code uses of it is not named`
      : 'No interface: what the code uses of it is not named';
  }
  return [how, ...used].filter(Boolean).join(' · ');
}

/** What a pin says of its operation, and its look, by kind. */
const PIN = {
  read: ['reads', 'out'],
  change: ['changes', 'out'],
  hard: ['is hard to undo', 'hard'],
  import: ['is taken from the package', 'out'],
};

/**
 * The pins of a system: one for each operation the code runs on it, in the order of the kinds. Each is an interface
 * name of the system, as a part has its own; one the map doc does not name is yet to be declared.
 * @returns {Array<{ name: string, kind: string | null, files: string[], used: true, tone: string, says: string }>}
 */
export function pinsOf(system) {
  return KINDS.flatMap(([kind]) =>
    (system?.operations ?? [])
      .filter((one) => one.kind === kind && one.files.length > 0)
      .map((one) => {
        const [says, tone] = PIN[kind] ?? ['is not in the map doc: declare it', 'undeclared'];
        const files = one.files.length;
        return {
          name: one.name,
          kind,
          file: null,
          files: one.files,
          used: true,
          tone,
          says: `${one.name}: ${says} · run from ${files} ${files === 1 ? 'file' : 'files'}`,
        };
      }),
  );
}

/** The operations of `system` that the files of one part run: what that part depends on. */
export function usedBy(system, files) {
  const own = new Set(files);
  return (system?.operations ?? []).filter((one) => one.files.some((file) => own.has(file))).map((one) => one.name);
}
