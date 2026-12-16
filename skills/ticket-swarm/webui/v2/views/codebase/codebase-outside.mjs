export const ROLES = [
  ['product', 'Product'],
  ['storage', 'Storage'],
  ['agents', 'Agents'],
  ['testing', 'Testing'],
  ['checks', 'Checks'],
];

const known = (role) => ROLES.find(([id]) => id === role);

export const roleNames = (system) =>
  (system?.roles ?? [])
    .map((role) => known(role)?.[1])
    .filter(Boolean)
    .join(', ');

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

export function usedText(system) {
  const users = (system?.users ?? []).length;
  const reach = users === 0 ? 'no code imports it' : `${users} ${users === 1 ? 'part uses' : 'parts use'} it`;
  const roles = roleNames(system);
  return roles ? `${roles} · ${reach}` : `${reach[0].toUpperCase()}${reach.slice(1)}`;
}

export const KINDS = [
  ['read', 'Reads', 'read', ''],
  ['change', 'Changes', 'change', ''],
  ['hard', 'Hard to undo', 'hard to undo', 'bad'],
  ['import', 'Takes', 'taken', ''],
  [null, 'Not in the map doc', 'not in the map doc', 'warn'],
];

const usedOf = (system) =>
  KINDS.map(([kind, title, word, tone]) => ({
    title,
    word,
    tone,
    names: (system?.operations ?? []).filter((one) => one.kind === kind && one.files.length > 0).map((one) => one.name),
  })).filter((one) => one.names.length > 0);

export const reachOf = (system) => [...(system?.commands ?? []), ...(system?.packages ?? [])].join(', ');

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

const PIN = {
  read: ['reads', 'out'],
  change: ['changes', 'out'],
  hard: ['is hard to undo', 'hard'],
  import: ['is taken from the package', 'out'],
};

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

export function usedBy(system, files) {
  const own = new Set(files);
  return (system?.operations ?? []).filter((one) => one.files.some((file) => own.has(file))).map((one) => one.name);
}
