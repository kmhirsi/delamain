// What the product relies on and the repo does not hold (SPEC 5.10): each system outside with the parts that reach it
// and the operations the code runs on it, set against those the map doc names; the files of the repo that are read
// and not run (data), with the parts that name them; and the findings of the Security lens. Pure: it reads the texts
// it is given.
import path from 'node:path';
import { isReadable } from './architecture-uses.mjs';
import { TEST_NAME } from './map-reader.mjs';

const MAP_DOC = 'docs/MAP.md';
/** A quote of a string in code. */
const Q = '[\'"`]';
/** A word of an operation in code: `'worktree'`. */
const WORD = `${Q}([a-z][a-z-]*)${Q}`;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const quoted = (word) => `${Q}${escape(word)}${Q}`;
const isTestFile = (file) => TEST_NAME.test(path.posix.basename(file));
const plural = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const code = (names) => listOf(names.map((name) => `\`${name}\``));
/** The files a finding names: the first few. */
const NAMED = 6;

/**
 * The roles of a dependency: what the repo relies on it for. The map doc names one or more for each system outside
 * (`Role: product, storage`).
 */
export const ROLES = ['product', 'storage', 'agents', 'testing', 'checks'];

/** The package file of a repo, which names the packages it depends on. */
export const PACKAGE_FILE = 'package.json';

/**
 * The packages that the package file `text` names, each as `runtime` (it ships with the product) or `dev` (a tool
 * of the repo). None for no file or one that does not parse.
 * @param {string | null} text
 * @returns {Map<string, 'runtime' | 'dev'>}
 */
export function listedOf(text) {
  let read = {};
  try {
    read = JSON.parse(text ?? '{}') ?? {};
  } catch {
    return new Map();
  }
  const names = (key) => Object.keys(read[key] ?? {});
  return new Map([
    ...['devDependencies', 'peerDependencies'].flatMap(names).map((name) => [name, 'dev']),
    ...['dependencies', 'optionalDependencies'].flatMap(names).map((name) => [name, 'runtime']),
  ]);
}

/** A git-like option with its value before the operation: `'-C', root,`. */
const OPTION = `(?:${Q}-C${Q}\\s*,\\s*[\\w.]+\\s*,\\s*)?`;

/**
 * The start of a direct call of one of `commands` in code, up to its first word: `('git', [`, `['git', `,
 * `git(root, `, `gitOk(exec, root, [`.
 */
function direct(commands) {
  const names = commands.map(escape).join('|');
  const wrapper = `\\b(?:${names})(?:[A-Z]\\w*)?\\(\\s*(?:[\\w.]+\\s*,\\s*){0,2}\\[?`;
  return `(?:${Q}(?:${names})${Q}\\s*,\\s*\\[?|${wrapper})\\s*${OPTION}`;
}

/**
 * The expression that finds the operation `name` in code. A flag is found as its string. Words are found after a direct
 * call of a command; those that no other code is likely to list (two words, or a word with a dash) also as the first
 * items of any list, for the arguments that are built before the call.
 */
function runs(name, commands) {
  if (name.startsWith('-')) {
    return new RegExp(quoted(name), 'u');
  }
  const words = `${name.split(/\s+/u).map(quoted).join('\\s*,\\s*')}\\s*[,\\])]`;
  const list = `\\[\\s*${OPTION}`;
  if (commands.length === 0) {
    return new RegExp(`${list}${words}`, 'u');
  }
  const lead = /[\s-]/u.test(name) ? `(?:${direct(commands)}|${list})` : direct(commands);
  return new RegExp(`${lead}${words}`, 'u');
}

/**
 * The operations that the code runs on a system by a direct call of one of its commands, and the lists that start
 * with the first word of an operation of two words (`['issue', 'close'`): each as its words.
 */
function callsOf(text, commands, groups) {
  const found = [...text.matchAll(new RegExp(`${direct(commands)}${WORD}(?:\\s*,\\s*${WORD})?`, 'gu'))].map((m) => [
    m[1],
    m[2],
  ]);
  if (groups.size > 0) {
    const group = [...groups].map(escape).join('|');
    for (const m of text.matchAll(new RegExp(`\\[\\s*${Q}(${group})${Q}\\s*,\\s*${WORD}`, 'gu'))) {
      found.push([m[1], m[2]]);
    }
  }
  return found;
}

/**
 * The operations of a system: those the map doc names, each with the files that run it, then those the code runs and
 * the map doc does not name (`kind` null). With no operation in the map doc there is none: the interface is not
 * declared.
 */
function operationsOf(system, { scope, texts, commands }) {
  const declared = system.operations ?? [];
  if (declared.length === 0) {
    return [];
  }
  return ranOf(system, declared, { scope, texts, commands });
}

/**
 * The names that the code takes from the packages of a system, each with the files that import it (`kind`
 * `import`): what of the package the repo depends on. Test files are not counted.
 */
function takenOf(system, imports) {
  const taken = new Map();
  for (const one of imports) {
    if (system.packages.includes(one.package) && !isTestFile(one.file)) {
      for (const name of one.names ?? []) {
        taken.set(name, [...new Set([...(taken.get(name) ?? []), one.file])]);
      }
    }
  }
  return [...taken].map(([name, files]) => ({ name, kind: 'import', files: files.toSorted() }));
}

function ranOf(system, declared, { scope, texts, commands }) {
  const rows = declared.map(({ name, kind }) => {
    const find = runs(name, system.commands);
    return { name, kind, files: scope.filter((file) => find.test(texts.get(file) ?? '')) };
  });
  if (system.commands.length === 0) {
    return rows;
  }
  const known = new Set(declared.map((one) => one.name));
  const groups = new Set(declared.filter((one) => one.name.includes(' ')).map((one) => one.name.split(' ')[0]));
  const extra = new Map();
  for (const file of scope) {
    for (const [first, second] of callsOf(texts.get(file) ?? '', system.commands, groups)) {
      const name = groups.has(first) ? second && `${first} ${second}` : first;
      // A list of command names (`['gh', 'git']`) runs none of them.
      if (name && !known.has(name) && !commands.has(first)) {
        extra.set(name, [...new Set([...(extra.get(name) ?? []), file])]);
      }
    }
  }
  return [...rows, ...[...extra].map(([name, files]) => ({ name, kind: null, files }))];
}

/**
 * The systems outside the repo with the parts that reach each: those the map doc names, by the commands the code runs
 * (a call whose first argument is the name of the command) and the packages it imports for them, then each other
 * package, by its name. Built-in modules and test files are not counted. A system that no part reaches is left out.
 * Each has the operations of its interface (`operationsOf`), its door and what it brings in. A package that the
 * package file of the repo names (`listed`: its name to `runtime` or `dev`) is a system too, with no part that
 * reaches it when no code imports it. Each system has its roles, its reason and its contract (`contractOf`).
 */
export function outsideOf(declared, { files, imports, texts, support = [], listed = new Map() }) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const claimed = new Set(declared.flatMap((one) => one.packages));
  const packages = [...new Set(imports.filter((one) => one.package && !one.builtin).map((one) => one.package))];
  const systems = [
    ...declared,
    ...[...new Set([...packages, ...listed.keys()])]
      .filter((name) => !claimed.has(name) && !declared.some((one) => one.name === name))
      .map((name) => ({ name, purpose: 'A package.', commands: [], packages: [name], unnamed: true })),
  ];
  const sources = files.map((file) => file.path).filter((file) => !isTestFile(file) && isReadable(file));
  // The operations are those of the product: a part of the support tier (the test harnesses) runs its own.
  const product = (file) => !support.includes(partOf.get(file));
  const allCommands = new Set(declared.flatMap((one) => one.commands));
  return systems
    .map((system) => {
      const reached = new Set(
        imports.filter((one) => system.packages.includes(one.package) && !isTestFile(one.file)).map((one) => one.file),
      );
      let scope = [];
      if (system.commands.length > 0) {
        const names = system.commands.map(escape).join('|');
        const call = new RegExp(`\\(\\s*${Q}(?:${names})${Q}\\s*,`, 'u');
        const mentions = new RegExp(`${Q}(?:${names})${Q}|\\b(?:${names})(?:[A-Z]\\w*)?\\(`, 'u');
        scope = sources.filter((file) => mentions.test(texts.get(file) ?? ''));
        scope.filter((file) => call.test(texts.get(file))).forEach((file) => reached.add(file));
      }
      // The parts the map doc names reach it too, by no file that the code shows.
      const parts = new Set(files.map((file) => file.part));
      const declaredUsers = (system.usedBy ?? []).filter((part) => parts.has(part));
      if (system.commands.length === 0) {
        scope = sources.filter((file) => declaredUsers.includes(partOf.get(file)));
      }
      const operations = [
        ...operationsOf(system, { scope: scope.filter(product), texts, commands: allCommands }),
        ...takenOf(system, imports),
      ];
      operations.flatMap((one) => (system.commands.length > 0 ? one.files : [])).forEach((file) => reached.add(file));
      const users = new Map(declaredUsers.map((part) => [part, []]));
      for (const file of reached) {
        const part = partOf.get(file);
        if (part) {
          users.set(part, [...(users.get(part) ?? []), file]);
        }
      }
      const { name, purpose, commands, packages: imported } = system;
      const kinds = imported.map((one) => listed.get(one)).filter(Boolean);
      const out = {
        name,
        purpose,
        commands,
        packages: imported,
        users: [...users].map(([part, list]) => ({ part, files: list.toSorted() })),
        operations,
        door: parts.has(system.door) ? system.door : null,
        brings: system.brings ?? null,
        roles: system.roles ?? [],
        why: system.why ?? null,
        named: !system.unnamed,
        // A library is code the repo takes in by a package; a service is a program or a site it talks to.
        kind: commands.length === 0 && imported.length > 0 ? 'library' : 'service',
        // How the package file of the repo lists it: `runtime` when one of its packages ships with the product.
        listed: kinds.includes('runtime') ? 'runtime' : (kinds[0] ?? null),
      };
      out.contract = contractOf(out, support);
      return out;
    })
    .filter((system) => system.users.length > 0 || system.listed !== null);
}

/** How many parts reach a system directly before it needs one door. */
const DOOR_FROM = 3;

/**
 * The contract of a system outside: what the map doc has to say of it for the repo to rely on it knowingly, and what
 * of that is missing. It is clear with a known role, a reason, the operations the code runs on it when it is reached
 * by a command (or the names it takes from its package), and one door when three parts or more of the product reach it.
 * @returns {{ clear: boolean, missing: string[] }}
 */
function contractOf(system, support) {
  const unknown = system.roles.filter((role) => !ROLES.includes(role));
  const reachers = system.users.filter((user) => user.files.length > 0 && !support.includes(user.part));
  const missing = [
    system.roles.length === 0 ? 'No role: what the repo relies on it for' : null,
    unknown.length > 0 ? `A role that is not known: ${unknown.join(', ')}` : null,
    system.why ? null : 'No reason: why the repo relies on it',
    system.commands.length > 0 && system.operations.every((one) => one.kind === 'import')
      ? 'Its operations are not in the map doc'
      : null,
    system.commands.length === 0 && system.operations.length === 0 && system.users.length > 0
      ? 'What the code uses of it is not named'
      : null,
    system.operations.some((one) => one.kind === null) ? 'The code runs operations the map doc does not name' : null,
    !system.door && reachers.length >= DOOR_FROM ? `No one door: ${reachers.length} parts reach it directly` : null,
  ].filter(Boolean);
  return { clear: missing.length === 0, missing };
}

/** The finding of a system outside with no role or no reason in the map doc; none when it has both. */
function reasonFinding(system) {
  const unknown = system.roles.filter((role) => !ROLES.includes(role));
  if (system.roles.length > 0 && unknown.length === 0 && system.why) {
    return null;
  }
  const keys = [system.roles.length === 0 || unknown.length > 0 ? '`Role:`' : null, system.why ? null : '`Why:`'];
  const ask = `say what it is for with ${keys.filter(Boolean).join(' and ')}`;
  const roles = `A role is one of ${ROLES.join(', ')}.`;
  let text = `${system.name} is in ${MAP_DOC} with ${system.roles.length === 0 && !system.why ? 'no role and no reason' : 'a contract that is not whole'}: ${ask}. ${roles}`;
  if (!system.named) {
    const from = system.users.length > 0 ? 'The code imports' : 'The package file of the repo names';
    text = `${from} \`${system.name}\`, and ${MAP_DOC} does not say why: add it to the Outside section with \`Packages:\`, \`Role:\` and \`Why:\`, or drop the package. ${roles}`;
  } else if (unknown.length > 0) {
    text = `${MAP_DOC} gives ${system.name} the role ${code(unknown)}, which is not known: ${ask}. ${roles}`;
  }
  return {
    id: `outside-reason:${system.name}`,
    kind: 'outside-reason',
    title: system.name,
    measure: system.named ? 'contract not whole' : 'not in the map doc',
    // A package of the tools of the repo, which does not ship with the product, is a note.
    severity: !system.named && system.listed === 'dev' ? 'info' : 'warning',
    text,
    places: [MAP_DOC],
  };
}

/**
 * The Structure findings of the systems outside: an operation the code runs and the map doc does not name, one the map
 * doc names and no code runs, and a part that reaches a system around its door. A part of the support tier (a test
 * harness) is held to no door. A system with no role or no reason in the map doc is a finding too.
 * @param {ReturnType<typeof outsideOf>} outside
 * @param {string[]} [support] the names of the parts of the support tier
 */
export function outsideFindings(outside, support = []) {
  const found = [];
  for (const system of outside) {
    const reason = reasonFinding(system);
    if (reason) {
      found.push(reason);
    }
    const extra = system.operations.filter((one) => one.kind === null);
    const gone = system.operations.filter((one) => one.kind !== null && one.files.length === 0);
    if (extra.length > 0) {
      const places = [...new Set(extra.flatMap((one) => one.files))];
      found.push({
        id: `outside-undeclared:${system.name}`,
        kind: 'outside-undeclared',
        title: system.name,
        measure: plural(extra.length, 'operation'),
        weight: extra.length,
        names: extra.map((one) => one.name),
        severity: 'warning',
        text: `The code runs ${code(extra.map((one) => one.name))} on ${system.name}, and ${MAP_DOC} does not name ${extra.length === 1 ? 'it' : 'them'}: add ${extra.length === 1 ? 'it' : 'each'} to the Reads, the Changes or the Hard to undo of ${system.name}.`,
        places,
        files: places,
      });
    }
    if (gone.length > 0) {
      found.push({
        id: `outside-gone:${system.name}`,
        kind: 'outside-gone',
        title: system.name,
        measure: plural(gone.length, 'operation'),
        weight: gone.length,
        names: gone.map((one) => one.name),
        severity: 'info',
        text: `${MAP_DOC} names ${code(gone.map((one) => one.name))} under ${system.name}, and no code was found that runs ${gone.length === 1 ? 'it' : 'them'}.`,
        places: [MAP_DOC],
      });
    }
    const around = system.door
      ? system.users.filter(
          (user) => user.part !== system.door && user.files.length > 0 && !support.includes(user.part),
        )
      : [];
    if (around.length > 0) {
      const places = around.flatMap((user) => user.files);
      found.push({
        id: `outside-door:${system.name}`,
        kind: 'outside-door',
        title: `${system.name}, around ${system.door}`,
        measure: plural(places.length, 'file'),
        weight: places.length,
        severity: 'warning',
        text: `${listOf(around.map((user) => user.part))} ${around.length === 1 ? 'reaches' : 'reach'} ${system.name} from ${plural(places.length, 'file')}, around its door, ${system.door}.`,
        place: around[0].part,
        parts: around.map((user) => user.part),
        places,
        files: places,
      });
    }
  }
  return found;
}

/** The kinds of data file, the first that takes a file wins. A file of none of them is code, or is not shown. */
const DATA_KINDS = [
  ['Test data', /(?:^|\/)(?:fixtures|__fixtures__|testdata|__snapshots__)\/(?!.*\.(?:[cm]?[jt]sx?|py|rb|go|rs)$)/iu],
  [
    'Agent instructions',
    /(?:^|\/)(?:CLAUDE|AGENTS|SKILL)\.md$|(?:^|\/)(?:skills|agents|\.claude|\.agents)\/.*\.mdx?$/u,
  ],
  ['Config', /\.(?:json|jsonc|ya?ml|toml|ini|conf|properties|env\.example)$|(?:^|\/)\.[\w.-]+$/iu],
  ['Docs', /\.(?:mdx?|txt|rst|adoc)$/iu],
  ['Styles and pages', /\.(?:css|scss|sass|less|html?)$/iu],
  ['Images and fonts', /\.(?:png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|otf|mp4|webm)$/iu],
];
/** A file name that many folders have: the name of its folder is what the code names. */
const COMMON = /^(?:SKILL|README|index|package|config)\./iu;

export const dataKind = (file) => DATA_KINDS.find(([, is]) => is.test(file))?.[0] ?? null;

/** The expression that finds the name of the data file `file` in code: its path, or its name in quotes. */
function namesFile(file) {
  const base = path.posix.basename(file);
  const folder = path.posix.basename(path.posix.dirname(file));
  if (COMMON.test(base) && folder !== '.') {
    return new RegExp(`${escape(folder)}/${escape(base)}|${quoted(folder)}[^\\n]*${quoted(base)}`, 'u');
  }
  return new RegExp(`[/'"\`]${escape(base)}${Q}`, 'u');
}

/**
 * The files of the repo that are read and not run, by kind: agent instructions, config, docs, styles and pages, images
 * and fonts, test data. Each kind has its files with their lines, and the parts whose code names one of them: the
 * readers, each with the files that name and the data files they name. Tests name test data; they count there alone.
 * @param {{ tracked: string[], lines: Map<string, number>, texts: Map<string, string> }} tree
 * @param {Array<{ path: string, part: string }>} files the files of the map
 */
export function dataOf({ tracked, lines, texts }, files) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const sources = files.map((file) => file.path).filter(isReadable);
  const kinds = new Map(DATA_KINDS.map(([kind]) => [kind, { kind, files: [], lines: 0, readers: new Map() }]));
  for (const file of tracked) {
    const kind = kinds.get(dataKind(file));
    if (!kind || isReadable(file)) {
      continue;
    }
    const find = namesFile(file);
    const readers = sources.filter(
      (source) => (kind.kind === 'Test data' || !isTestFile(source)) && find.test(texts.get(source) ?? ''),
    );
    kind.files.push({ path: file, lines: lines.get(file) ?? 0, part: partOf.get(file) ?? null, readers });
    kind.lines += lines.get(file) ?? 0;
    for (const reader of readers) {
      const row = kind.readers.get(partOf.get(reader)) ?? {
        part: partOf.get(reader),
        files: new Set(),
        reads: new Set(),
      };
      row.files.add(reader);
      row.reads.add(file);
      kind.readers.set(row.part, row);
    }
  }
  return [...kinds.values()]
    .filter((kind) => kind.files.length > 0)
    .map((kind) => ({
      kind: kind.kind,
      files: kind.files,
      lines: kind.lines,
      readers: [...kind.readers.values()]
        .map((row) => ({ part: row.part, files: [...row.files].toSorted(), reads: [...row.reads].toSorted() }))
        .toSorted((a, b) => b.reads.length - a.reads.length),
    }));
}

/** The files of `part` among `files`, as the end of a finding: `: a.mjs, b.mjs and 3 more.` */
function named(files) {
  const names = files.map((file) => path.posix.basename(file));
  return names.length > NAMED ? listOf([...names.slice(0, NAMED), `${names.length - NAMED} more`]) : listOf(names);
}

/** The files of each part among `files`, in the order of their first one. */
const byPart = (files, partOf) => [...Map.groupBy(files, (file) => partOf.get(file))].filter(([part]) => part);

const SHELL = /\bshell:\s*true\b/u;
const LISTENS = /\bcreateServer\s*\(/u;

function finding(id, severity, text, parts, places) {
  return {
    id: `security:${id}`,
    kind: `security-${id.split(':')[0]}`,
    title: id.split(':').slice(1).join(', from '),
    measure: plural(places.length, 'file'),
    weight: places.length,
    lens: 'security',
    severity,
    text,
    place: parts[0],
    parts,
    places,
    files: places,
  };
}

/**
 * The findings of the Security lens: where something from outside gets in, and where the code can do what is hard to
 * undo. Each library is a note there: the map shows the services only. Each is a fact of the code or of the map doc, as a sentence with its files: what an outside system brings in
 * that the repo does not write, the parts that open a port, the parts that run an operation that is hard to undo, and
 * the parts that run a command line through a shell.
 * @param {ReturnType<typeof outsideOf>} outside
 * @param {{ files: Array<{ path: string, part: string }>, texts: Map<string, string>, support?: string[] }} read
 */
export function securityFindings(outside, { files, texts, support = [] }) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const sources = files
    .map((file) => file.path)
    .filter((file) => !isTestFile(file) && isReadable(file) && !support.includes(partOf.get(file)));
  const found = [];
  // Each library: code of others that runs with the rights of the product, or of the tools of the repo.
  for (const system of outside.filter((one) => one.kind === 'library')) {
    const parts = system.users.map((user) => user.part);
    const places = system.users.flatMap((user) => user.files);
    const names = code(system.packages);
    const where = system.listed === 'runtime' ? 'ships with the product' : 'is a tool of the repo';
    const who = parts.length > 0 ? `${listOf(parts)} ${parts.length === 1 ? 'uses' : 'use'} it` : 'no code imports it';
    const text = `${system.name} is a library (${names}) that ${where}: ${who}. Its code is not written here, so its version is what is trusted.`;
    found.push(finding(`library:${system.name}`, 'info', text, parts, places));
  }
  for (const system of outside.filter((one) => one.brings)) {
    const parts = system.users.map((user) => user.part).filter((part) => !support.includes(part));
    const text = `${system.name} brings in ${system.brings}. ${listOf(parts)} ${parts.length === 1 ? 'reads' : 'read'} it: it is data, and no instruction to the code or to an agent.`;
    found.push(
      finding(
        `brings:${system.name}`,
        'warning',
        text,
        parts,
        system.users.flatMap((user) => user.files),
      ),
    );
  }
  for (const [part, list] of byPart(
    sources.filter((file) => LISTENS.test(texts.get(file) ?? '')),
    partOf,
  )) {
    const text = `${part} opens a port (${named(list)}): each route must check who asks, by the address and the origin of the request.`;
    found.push(finding(`port:${part}`, 'warning', text, [part], list));
  }
  for (const system of outside) {
    const hard = system.operations.filter((one) => one.kind === 'hard' && one.files.length > 0);
    for (const [part, list] of byPart([...new Set(hard.flatMap((one) => one.files))], partOf)) {
      const ops = hard.filter((one) => one.files.some((file) => list.includes(file))).map((one) => one.name);
      const verb = ops.every((name) => name.startsWith('-')) ? 'passes' : 'runs';
      const text = `${part} ${verb} ${code(ops)} ${verb === 'runs' ? 'on' : 'to'} ${system.name}, which is hard to undo (${named(list)}).`;
      found.push(finding(`hard:${system.name}:${part}`, 'warning', text, [part], list));
    }
  }
  for (const [part, list] of byPart(
    sources.filter((file) => SHELL.test(texts.get(file) ?? '')),
    partOf,
  )) {
    const text = `${part} runs command lines through a shell in ${plural(list.length, 'file')} (${named(list)}): what a line holds must come from the repo or its owner.`;
    found.push(finding(`shell:${part}`, 'info', text, [part], list));
  }
  return found;
}
