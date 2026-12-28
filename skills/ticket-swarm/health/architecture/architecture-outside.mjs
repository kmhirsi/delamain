import path from 'node:path';
import { isReadable, isTestFile } from './architecture-uses.mjs';
import { digestOf, readCache } from './read-cache.mjs';

const MAP_DOC = 'docs/MAP.md';
const Q = '[\'"`]';
const WORD = `${Q}([a-z][a-z-]*)${Q}`;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const quoted = (word) => `${Q}${escape(word)}${Q}`;
const plural = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const code = (names) => listOf(names.map((name) => `\`${name}\``));
const NAMED = 6;

export const ROLES = ['product', 'storage', 'agents', 'testing', 'checks'];

export const PACKAGE_FILE = 'package.json';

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

const OPTION = `(?:${Q}-C${Q}\\s*,\\s*[\\w.]+\\s*,\\s*)?`;

function direct(commands) {
  const names = commands.map(escape).join('|');
  const wrapper = `\\b(?:${names})(?:[A-Z]\\w*)?\\(\\s*(?:[\\w.]+\\s*,\\s*){0,2}\\[?`;
  return `(?:${Q}(?:${names})${Q}\\s*,\\s*\\[?|${wrapper})\\s*${OPTION}`;
}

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

function operationsOf(system, { scope, texts, commands }) {
  const declared = system.operations ?? [];
  if (declared.length === 0) {
    return [];
  }
  return ranOf(system, declared, { scope, texts, commands });
}

function gather(groups, name, file) {
  if (groups.has(name)) {
    groups.get(name).add(file);
  } else {
    groups.set(name, new Set([file]));
  }
}

function takenOf(imports) {
  const taken = new Map();
  for (const one of imports) {
    for (const name of one.names ?? []) {
      gather(taken, name, one.file);
    }
  }
  return [...taken].map(([name, files]) => ({ name, kind: 'import', files: [...files].toSorted() }));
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
      if (name && !known.has(name) && !commands.has(first)) {
        gather(extra, name, file);
      }
    }
  }
  return [...rows, ...[...extra].map(([name, files]) => ({ name, kind: null, files: [...files] }))];
}

function mentionOf(commands) {
  const names = commands.map(escape).join('|');
  return new RegExp(`${Q}(?:${names})${Q}|\\b(?:${names})(?:[A-Z]\\w*)?\\(`, 'u');
}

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
  const product = (file) => !support.includes(partOf.get(file));
  const allCommands = new Set(declared.flatMap((one) => one.commands));
  const anyCommand = allCommands.size > 0 ? mentionOf([...allCommands]) : null;
  const calling = anyCommand ? sources.filter((file) => anyCommand.test(texts.get(file) ?? '')) : [];
  const byPackage = Map.groupBy(
    imports.map((one, at) => ({ ...one, at })).filter((one) => one.package && !isTestFile(one.file)),
    (one) => one.package,
  );
  const parts = new Set(files.map((file) => file.part));
  return systems
    .map((system) => {
      const taken = [...new Set(system.packages)]
        .flatMap((name) => byPackage.get(name) ?? [])
        .toSorted((a, b) => a.at - b.at);
      const reached = new Set(taken.map((one) => one.file));
      let scope = [];
      if (system.commands.length > 0) {
        const names = system.commands.map(escape).join('|');
        const call = new RegExp(`\\(\\s*${Q}(?:${names})${Q}\\s*,`, 'u');
        const mentions = mentionOf(system.commands);
        scope = calling.filter((file) => {
          const text = texts.get(file) ?? '';
          return system.commands.some((command) => text.includes(command)) && mentions.test(text);
        });
        scope.filter((file) => call.test(texts.get(file))).forEach((file) => reached.add(file));
      }
      const declaredUsers = (system.usedBy ?? []).filter((part) => parts.has(part));
      if (system.commands.length === 0) {
        scope = sources.filter((file) => declaredUsers.includes(partOf.get(file)));
      }
      const operations = [
        ...operationsOf(system, { scope: scope.filter(product), texts, commands: allCommands }),
        ...takenOf(taken),
      ];
      operations.flatMap((one) => (system.commands.length > 0 ? one.files : [])).forEach((file) => reached.add(file));
      const users = new Map(declaredUsers.map((part) => [part, []]));
      for (const file of reached) {
        const part = partOf.get(file);
        if (part) {
          if (users.has(part)) {
            users.get(part).push(file);
          } else {
            users.set(part, [file]);
          }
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
        kind: commands.length === 0 && imported.length > 0 ? 'library' : 'service',
        listed: kinds.includes('runtime') ? 'runtime' : (kinds[0] ?? null),
      };
      out.contract = contractOf(out, support);
      return out;
    })
    .filter((system) => system.users.length > 0 || system.listed !== null);
}

const DOOR_FROM = 3;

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
    severity: !system.named && system.listed === 'dev' ? 'info' : 'warning',
    text,
    places: [MAP_DOC],
  };
}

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
const COMMON = /^(?:SKILL|README|index|package|config)\./iu;

export const dataKind = (file) => DATA_KINDS.find(([, is]) => is.test(file))?.[0] ?? null;

const HANDLED = /(?:^|\/)(?:skills\/[^/]+\/SKILL|agents\/[^/]+)\.md$/u;

export function handleOf(file) {
  if (!HANDLED.test(file)) {
    return null;
  }
  const { name, dir } = path.posix.parse(file);
  return name === 'SKILL' ? path.posix.basename(dir) : name;
}

const LISTED = `${Q}[a-z\\d]+(?:-[a-z\\d]+)+${Q}`;

const SHORT = 3;

function namesHandle(handle) {
  const word = escape(handle);
  if (handle.includes('-')) {
    return `[/'"\`]${word}(?:['"\`\\s]|\\.md\\b|/SKILL\\.md\\b)`;
  }
  const inList = `${LISTED}[^[\\]]*${quoted(handle)}|${quoted(handle)}[^[\\]]*${LISTED}`;
  const alone = [
    `(?:skills|agents)/${word}(?:/SKILL)?(?:\\.md\\b|['"\`\\s])`,
    `${Q}/${word}(?:['"\`\\s])`,
    `\\bskill:\\s*${quoted(handle)}`,
  ];
  return [...alone, ...(handle.length > SHORT ? [`\\[[^[\\]]*(?:${inList})[^[\\]]*\\]`] : [])].join('|');
}

function namesFile(file) {
  const handle = handleOf(file);
  if (handle) {
    return new RegExp(namesHandle(handle), 'u');
  }
  const base = path.posix.basename(file);
  const folder = path.posix.basename(path.posix.dirname(file));
  if (COMMON.test(base) && folder !== '.') {
    return new RegExp(`${escape(folder)}/${escape(base)}|${quoted(folder)}[^\\n]*${quoted(base)}`, 'u');
  }
  return new RegExp(`[/'"\`]${escape(base)}${Q}`, 'u');
}

const NAMED_TOKEN = /(?<=[/'"`])[^/'"`\n]+(?=['"`])/gu;
const COMMON_TOKEN = /(?:SKILL|README|index|package|config)(?:\.[\w-]+)+/giu;

function* heads(token) {
  for (let end = token.length; end > 0; end = token.lastIndexOf('.', end - 1)) {
    yield token.slice(0, end);
  }
}

function finderOf(names) {
  const handled = names.map((name) => [handleOf(name), name]).filter(([handle]) => handle);
  const byBase = Map.groupBy(
    names.filter((name) => !handleOf(name)),
    (name) => path.posix.basename(name),
  );
  return (text) => {
    const near = new Set(handled.filter(([handle]) => text.includes(handle)).map(([, name]) => name));
    const add = (base) => byBase.get(base)?.forEach((name) => near.add(name));
    for (const [token] of text.matchAll(NAMED_TOKEN)) {
      add(token);
    }
    for (const [token] of text.matchAll(COMMON_TOKEN)) {
      for (const head of heads(token)) {
        add(head);
      }
    }
    return [...near];
  };
}

const mentions = readCache();

function mentionsIn(sources, texts, names, wanted) {
  const finds = new Map();
  const near = finderOf(names);
  const all = names.join('\n');
  const readers = new Map(names.map((name) => [name, []]));
  mentions.begin();
  for (const source of sources) {
    const text = texts.get(source) ?? '';
    const kept = mentions.get(`${source}\n${digestOf(text)}`, () => ({ all: null, hits: [] }));
    if (kept.all !== all) {
      const hits = near(text).filter((name) => {
        if (!wanted(source, name)) {
          return false;
        }
        if (!finds.has(name)) {
          finds.set(name, namesFile(name));
        }
        return finds.get(name).test(text);
      });
      Object.assign(kept, { all, hits });
    }
    for (const name of kept.hits) {
      readers.get(name).push(source);
    }
  }
  return readers;
}

export function dataOf({ tracked, lines, texts }, files) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const sources = files.map((file) => file.path).filter(isReadable);
  const tests = new Set(sources.filter(isTestFile));
  const kinds = new Map(DATA_KINDS.map(([kind]) => [kind, { kind, files: [], lines: 0, readers: new Map() }]));
  const held = tracked.filter((file) => !isReadable(file)).map((file) => [file, dataKind(file)]);
  const kindOf = new Map(held.filter(([, kind]) => kind));
  const readersOf = mentionsIn(
    sources,
    texts,
    [...kindOf.keys()],
    (source, file) => kindOf.get(file) === 'Test data' || !tests.has(source),
  );
  for (const [file, name] of kindOf) {
    const kind = kinds.get(name);
    const readers = readersOf.get(file);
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

function named(files) {
  const names = files.map((file) => path.posix.basename(file));
  return names.length > NAMED ? listOf([...names.slice(0, NAMED), `${names.length - NAMED} more`]) : listOf(names);
}

const byPart = (files, partOf) => [...Map.groupBy(files, (file) => partOf.get(file))].filter(([part]) => part);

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

const RUNS = new Set(['shell', 'command']);
const OPEN = new Set(['port', 'route', 'message', 'call']);

function wayFindings(ways, pick, tell) {
  const own = ways.filter((one) => one.part && !one.dev && pick(one));
  return [...Map.groupBy(own, (one) => one.part)].map(([part, list]) =>
    tell(part, [...new Set(list.map((one) => one.file))], [...new Set(list.map((one) => one.name))]),
  );
}

const lower = (text) => `${text[0].toLowerCase()}${text.slice(1)}`;

export function securityFindings(outside, { files, ways = [], support = [] }) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const found = [];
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
  const open = wayFindings(
    ways,
    (one) => OPEN.has(one.way),
    (part, list, names) => {
      const text = `${part} ${listOf(names.map(lower))} (${named(list)}): each request must be checked for who asks.`;
      return finding(`port:${part}`, 'warning', text, [part], list);
    },
  );
  const out = wayFindings(
    ways,
    (one) => one.side === 'out',
    (part, list, names) => {
      const text = `${part} ${listOf(names.map(lower))} (${named(list)}): the other end can lie, so check who answers and what comes back.`;
      return finding(`out:${part}`, 'info', text, [part], list);
    },
  );
  found.push(...open, ...out);
  for (const system of outside) {
    const hard = system.operations.filter((one) => one.kind === 'hard' && one.files.length > 0);
    for (const [part, list] of byPart([...new Set(hard.flatMap((one) => one.files))], partOf)) {
      const ops = hard.filter((one) => one.files.some((file) => list.includes(file))).map((one) => one.name);
      const verb = ops.every((name) => name.startsWith('-')) ? 'passes' : 'runs';
      const text = `${part} ${verb} ${code(ops)} ${verb === 'runs' ? 'on' : 'to'} ${system.name}, which is hard to undo (${named(list)}).`;
      found.push(finding(`hard:${system.name}:${part}`, 'warning', text, [part], list));
    }
  }
  const shell = wayFindings(
    ways,
    (one) => RUNS.has(one.way),
    (part, list) => {
      const text = `${part} runs commands in ${plural(list.length, 'file')} (${named(list)}): what a line holds must come from the repo or its owner.`;
      return finding(`shell:${part}`, 'info', text, [part], list);
    },
  );
  const risky = wayFindings(
    ways,
    (one) => one.side === 'danger' && !RUNS.has(one.way),
    (part, list, names) => {
      const text = `${part} has calls that are dangerous with text from outside, in ${named(list)}: ${listOf(names.map(lower))}.`;
      return finding(`call:${part}`, 'info', text, [part], list);
    },
  );
  return [...found, ...shell, ...risky];
}
