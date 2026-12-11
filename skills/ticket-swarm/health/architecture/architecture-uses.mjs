// The uses of the architecture record (SPEC 5.10): from the syntax tree of each JS and TS file (`oxc-parser`, the
// parse of the quality engine) the names it exports and, for each import, the file or package and the names taken.
// Uses roll up from files to parts. From them: what each part offers, who relies on each name, the uses around an
// interface, the parts with no interface, the tops, the base, the packages of each part and the names no part uses.
import { builtinModules } from 'node:module';
import path from 'node:path';
import { TEST_NAME } from './map-reader.mjs';

/** The name of `import *` and of a dynamic import: one use of all names. */
export const ALL_NAMES = 'all names';
export const NO_PART_USES = 'No part uses it';
export const DECLARED = 'declared';
const JS_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const EXTENSIONS = ['', '.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.json'];
const BUILTINS = new Set(builtinModules);

/** True for a file whose uses are read. */
export const isReadable = (file) => JS_TS.test(file);

const nameOf = (node) => (node?.type === 'Literal' ? String(node.value) : (node?.name ?? null));

/** The names that a binding pattern declares. */
function patternNames(pattern, into = []) {
  if (!pattern) {
    return into;
  }
  const rest = { RestElement: pattern.argument, AssignmentPattern: pattern.left };
  if (pattern.type === 'Identifier') {
    into.push(pattern.name);
  } else if (pattern.type === 'ObjectPattern') {
    pattern.properties.forEach((prop) => patternNames(prop.type === 'Property' ? prop.value : prop, into));
  } else if (pattern.type === 'ArrayPattern') {
    pattern.elements.forEach((element) => patternNames(element, into));
  } else if (rest[pattern.type]) {
    patternNames(rest[pattern.type], into);
  }
  return into;
}

/** The names that the declaration of an `export` declares. */
function declaredNames(declaration) {
  if (!declaration) {
    return [];
  }
  if (declaration.type === 'VariableDeclaration') {
    return declaration.declarations.flatMap((one) => patternNames(one.id));
  }
  return declaration.id ? [declaration.id.name] : [];
}

/** The import declarations of dynamic `import()` calls anywhere under `node`. */
function dynamicImports(node, into) {
  if (Array.isArray(node)) {
    node.forEach((child) => dynamicImports(child, into));
  } else if (node && typeof node === 'object') {
    if (node.type === 'ImportExpression' && node.source?.type === 'Literal' && typeof node.source.value === 'string') {
      into.push({ source: node.source.value, names: [ALL_NAMES] });
    }
    for (const key of Object.keys(node)) {
      if (key !== 'parent' && node[key] && typeof node[key] === 'object') {
        dynamicImports(node[key], into);
      }
    }
  }
}

const importedName = (spec) => {
  if (spec.type === 'ImportDefaultSpecifier') {
    return 'default';
  }
  return spec.type === 'ImportNamespaceSpecifier' ? ALL_NAMES : nameOf(spec.imported);
};

/** The parameters of the functions that an `export` declaration declares. */
function paramCount(declaration) {
  const functions = (declaration?.declarations ?? [declaration]).map((one) => (one?.init ? one.init : one));
  return functions.reduce((sum, one) => sum + (one?.params?.length ?? 0), 0);
}

/** What one top-level statement adds: names exported, names passed on from a source, names imported. */
function readStatement(node, into) {
  const source = node.source?.value;
  if (node.type === 'ImportDeclaration') {
    into.imports.push({ source, names: node.specifiers.map(importedName) });
  } else if (node.type === 'ExportNamedDeclaration' && source !== undefined) {
    const names = node.specifiers.map((spec) => ({ from: nameOf(spec.local), as: nameOf(spec.exported) }));
    into.passed.push({ source, names });
    into.imports.push({ source, names: names.map((one) => one.from) });
  } else if (node.type === 'ExportNamedDeclaration') {
    into.own.push(...declaredNames(node.declaration), ...node.specifiers.map((spec) => nameOf(spec.exported)));
    into.params += paramCount(node.declaration);
  } else if (node.type === 'ExportDefaultDeclaration') {
    into.own.push('default');
    into.params += paramCount(node.declaration);
  } else if (node.type === 'ExportAllDeclaration') {
    into.passed.push({ source, all: true, as: node.exported ? nameOf(node.exported) : null });
    into.imports.push({ source, names: [ALL_NAMES] });
  }
}

const TEST_FILE = /\.test\.[cm]?[jt]s$/u;
const SCRIPT_JOINS = new Set(['join', 'resolve']);

/** The text of a string literal or the head of a template literal; null for any other node. */
function textOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return node?.type === 'TemplateLiteral' ? (node.quasis[0]?.value?.cooked ?? null) : null;
}

/** The route in a string: its path without the query, or null when it is no route. */
const routeOf = (text) => {
  const route = text?.split('?')[0];
  return route && /^\/[\w./-]*$/u.test(route) && route.length > 1 ? route : null;
};

/** Collect the routes a file fetches, the routes it names and the script paths it joins, into `into`. */
function linkClues(node, into) {
  if (Array.isArray(node)) {
    node.forEach((child) => linkClues(child, into));
    return;
  }
  if (!node || typeof node !== 'object') {
    return;
  }
  if (node.type === 'CallExpression') {
    const callee = node.callee;
    const name = callee.type === 'MemberExpression' ? nameOf(callee.property) : nameOf(callee);
    const first = node.arguments[0];
    const heads = first?.type === 'ConditionalExpression' ? [first.consequent, first.alternate] : [first];
    for (const head of heads) {
      const route = routeOf(textOf(head));
      if (route) {
        into.fetched.add(route);
      }
    }
    if (callee.type === 'MemberExpression' && SCRIPT_JOINS.has(name)) {
      const parts = node.arguments.map(textOf).filter((one) => one !== null);
      if (parts.length > 0 && /\.[cm]?js$/u.test(parts.at(-1))) {
        into.scripts.add(parts.join('/'));
      }
    }
  }
  const taken =
    node.type === 'BinaryExpression'
      ? [node.left, node.right]
      : node.type === 'Property'
        ? [node.key]
        : node.type === 'SwitchCase'
          ? [node.test]
          : [];
  for (const one of taken) {
    const route = one?.type === 'Literal' ? routeOf(textOf(one)) : null;
    if (route) {
      into.named.add(route);
    }
  }
  for (const key of Object.keys(node)) {
    if (key !== 'parent' && node[key] && typeof node[key] === 'object') {
      linkClues(node[key], into);
    }
  }
}

/** The exports and imports of one file; null when it cannot be parsed. */
function parseFile(parser, file, text) {
  let program;
  try {
    program = parser.parseSync(path.basename(file), text).program;
  } catch {
    return null;
  }
  const into = {
    own: [],
    passed: [],
    imports: [],
    params: 0,
    fetched: new Set(),
    named: new Set(),
    scripts: new Set(),
  };
  for (const node of program.body) {
    readStatement(node, into);
  }
  dynamicImports(program.body, into.imports);
  linkClues(program.body, into);
  return into;
}

/** The tracked file that the relative import `source` of `from` names; null when none. */
function resolve(from, source, tracked) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), source));
  const swapped = base.replace(/\.[cm]?js$/u, (ext) => ext.replace('js', 'ts'));
  const candidates = [base, swapped, base.replace(/\.[cm]?js$/u, '')].flatMap((stem) =>
    EXTENSIONS.flatMap((ext) => [`${stem}${ext}`, `${stem}/index${ext}`]),
  );
  return candidates.find((candidate) => tracked.has(candidate)) ?? null;
}

/** The package that `source` names, and whether it is a built-in module. */
function packageOf(source) {
  const parts = source.split('/');
  const name = source.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const builtin = source.startsWith('node:') || BUILTINS.has(name);
  return { name: source.startsWith('node:') ? source : name, builtin };
}

/** All the names that `file` offers, with the names it passes on. */
function offered(file, parsed, tracked, seen = new Set()) {
  const info = parsed.get(file);
  if (!info || seen.has(file)) {
    return new Set();
  }
  seen.add(file);
  const names = new Set(info.own);
  for (const pass of info.passed) {
    if (!pass.all) {
      pass.names.forEach((one) => names.add(one.as));
    } else if (pass.as) {
      names.add(pass.as);
    } else {
      const target = pass.source.startsWith('.') ? resolve(file, pass.source, tracked) : null;
      if (target) {
        offered(target, parsed, tracked, seen).forEach((name) => names.add(name));
      }
    }
  }
  return names;
}

/** The part of each file; a test file belongs to the part of the file it tests. */
function partsOf(files, parts) {
  const own = new Map();
  for (const part of parts) {
    for (const area of part.areas ?? []) {
      (area.files ?? []).forEach((file) => own.set(file, part.name));
    }
  }
  for (const file of files) {
    if (file.part) {
      own.set(file.path, file.part);
    }
  }
  const result = new Map(own);
  for (const [file, part] of own) {
    const match = TEST_NAME.exec(path.posix.basename(file));
    if (match) {
      const dir = path.posix.dirname(file);
      const tested = [...own.keys()].find(
        (other) =>
          other !== file &&
          path.posix.dirname(other) === dir &&
          path.posix.basename(other, path.posix.extname(other)) === match.groups.stem &&
          !TEST_NAME.test(path.posix.basename(other)),
      );
      result.set(file, tested ? own.get(tested) : part);
    }
  }
  return result;
}

/** The imports of every file, each with the file or package it reaches. */
function importsOf(parsed, tracked, partOf) {
  const out = [];
  for (const [file, info] of parsed) {
    for (const one of info.imports) {
      const relative = one.source.startsWith('.');
      const target = relative ? resolve(file, one.source, tracked) : null;
      if (relative && !target) {
        continue;
      }
      const outside = relative ? null : packageOf(one.source);
      const names = [...new Set(one.names.length === 0 ? [ALL_NAMES] : one.names)];
      out.push({
        file,
        part: partOf.get(file) ?? null,
        target,
        targetPart: target ? (partOf.get(target) ?? null) : null,
        package: outside?.name ?? null,
        builtin: outside?.builtin ?? false,
        names,
      });
    }
  }
  return out;
}

/**
 * The links that no import carries: a file that fetches a route is linked to each file that names the route and does
 * not fetch it (the server), and a file that joins the path of a script is linked to that script.
 */
function routeAndScriptLinks(parsed, tracked, partOf) {
  const out = [];
  const add = (file, target) =>
    out.push({
      file,
      part: partOf.get(file) ?? null,
      target,
      targetPart: partOf.get(target) ?? null,
      package: null,
      builtin: false,
      names: [ALL_NAMES],
      route: true,
    });
  for (const [file, info] of parsed) {
    for (const route of info.fetched) {
      for (const [other, there] of parsed) {
        if (other !== file && !TEST_FILE.test(other) && there.fetched.size === 0 && there.named.has(route)) {
          add(file, other);
        }
      }
    }
    const spawns = info.imports.some((one) => one.source === 'node:child_process' || one.source === 'child_process');
    for (const raw of spawns ? info.scripts : []) {
      const script = path.posix.normalize(raw).replace(/^(\.\.?\/)+/u, '');
      const hits = [...tracked].filter((one) => (one === script || one.endsWith(`/${script}`)) && one !== file);
      for (const target of hits.length === 1 ? hits : []) {
        add(file, target);
      }
    }
  }
  const seen = new Set();
  return out.filter((one) => {
    const key = `${one.file}\n${one.target}`;
    return !seen.has(key) && seen.add(key);
  });
}

/** The uses of a file of one part by a file of another, one record for each user file and target file. */
function fineUses(imports) {
  const found = new Map();
  for (const one of imports) {
    // A test is the test surface of what it imports, not a use of it by its part.
    const test = TEST_NAME.test(path.posix.basename(one.file));
    if (test || !one.target || !one.part || !one.targetPart || one.part === one.targetPart) {
      continue;
    }
    const key = `${one.file}\n${one.target}`;
    const kept = found.get(key) ?? { user: one.part, userFile: one.file, part: one.targetPart, file: one.target };
    found.set(key, { ...kept, names: [...new Set([...(kept.names ?? []), ...one.names])] });
  }
  return [...found.values()];
}

/** The uses of one user part and target file: the file, the names taken, the user part and the number of uses. */
function rollUp(fine, interfaceOf) {
  const rolled = new Map();
  for (const use of fine) {
    const key = `${use.user}\n${use.file}`;
    const one = rolled.get(key) ?? {
      user: use.user,
      part: use.part,
      file: use.file,
      names: new Set(),
      uses: 0,
      userFiles: [],
      around: false,
      noInterface: false,
    };
    use.names.forEach((name) => one.names.add(name));
    one.uses += use.names.length;
    one.userFiles.push(use.userFile);
    const files = interfaceOf.get(use.part) ?? [];
    one.noInterface = files.length === 0;
    one.around = files.length > 0 && !files.includes(use.file);
    rolled.set(key, one);
  }
  return [...rolled.values()].map((one) => Object.assign(one, { names: [...one.names].toSorted() }));
}

/** The packages that the files of one part import, with the number of files that import each. */
function packagesOf(imports, part) {
  const packages = new Map();
  for (const one of imports.filter((entry) => entry.part === part && entry.package)) {
    const kept = packages.get(one.package) ?? { name: one.package, builtin: one.builtin, files: new Set() };
    kept.files.add(one.file);
    packages.set(one.package, kept);
  }
  return [...packages.values()]
    .map((one) => Object.assign(one, { files: one.files.size }))
    .toSorted((a, b) => b.files - a.files);
}

/** The names that one interface file offers, with the parts that rely on each. */
function namesOfInterface(file, names, fine) {
  const users = fine.filter((use) => use.file === file);
  return [...names].toSorted().map((name) => {
    const taking = users.filter((use) => use.names.includes(name) || use.names.includes(ALL_NAMES));
    const relied = [...new Set(taking.map((use) => use.user))];
    return {
      name,
      file,
      reliedOnBy: relied,
      uses: taking.length,
      used: relied.length > 0,
      note: relied.length > 0 ? '' : NO_PART_USES,
    };
  });
}

/** The files of a part with no interface that other parts reach, with the number of names each takes. */
function reachedOf(part, fine) {
  const files = new Map();
  for (const use of fine.filter((one) => one.part === part)) {
    const kept = files.get(use.file) ?? { file: use.file, names: new Set(), parts: new Set(), uses: 0 };
    use.names.forEach((name) => kept.names.add(name));
    kept.parts.add(use.user);
    kept.uses += use.names.length;
    files.set(use.file, kept);
  }
  return [...files.values()].map((one) => Object.assign(one, { names: one.names.size, parts: [...one.parts] }));
}

/**
 * The exports, imports, interfaces and uses of the JS and TS files.
 * @param {{ root?: string, files: Array<{ path: string, text?: string, part?: string }>,
 *   parts: Array<{ name: string, surface?: string | null, interfaceFiles?: string[],
 *   contracts?: Array<{ kind: string, where: string, for: string }>, areas?: Array<{ files?: string[] }> }>,
 *   parser: { parseSync: Function } | null }} opts
 */
export function usesOf({ files, parts, parser }) {
  const tracked = new Set(files.map((file) => file.path));
  const partOf = partsOf(files, parts);
  const parsed = new Map();
  for (const file of files) {
    const info = parser && isReadable(file.path) && file.text != null ? parseFile(parser, file.path, file.text) : null;
    if (info) {
      parsed.set(file.path, info);
    }
  }
  const imports = [...importsOf(parsed, tracked, partOf), ...routeAndScriptLinks(parsed, tracked, partOf)];
  const interfaceOf = new Map(parts.map((part) => [part.name, part.interfaceFiles ?? []]));
  const fine = fineUses(imports);
  const uses = rollUp(fine, interfaceOf);
  const exports = [...parsed.keys()].map((file) => ({
    file,
    part: partOf.get(file) ?? null,
    names: [...offered(file, parsed, tracked)].toSorted(),
    own: parsed.get(file).own.length,
    params: parsed.get(file).params,
    importers: imports.filter((one) => one.target === file).length,
  }));
  const interfaces = parts.map((part) => {
    const interfaceFiles = part.interfaceFiles ?? [];
    const reliedOnBy = [...new Set(fine.filter((use) => use.part === part.name).map((use) => use.user))];
    const names = interfaceFiles.flatMap((file) =>
      namesOfInterface(
        file,
        offered(file, parsed, tracked),
        fine.filter((use) => use.part === part.name),
      ),
    );
    const top = Boolean(part.surface) && interfaceFiles.length === 0;
    return {
      part: part.name,
      files: interfaceFiles,
      hasInterface: interfaceFiles.length > 0,
      top,
      base: parts.length > 1 && reliedOnBy.length * 2 > parts.length - 1,
      names,
      reliedOnBy,
      around: uses.filter((use) => use.part === part.name && use.around),
      reached: interfaceFiles.length === 0 ? reachedOf(part.name, fine) : [],
      unused: names.filter((one) => !one.used).map((one) => one.name),
      packages: packagesOf(imports, part.name),
      declared: (part.contracts ?? []).map((contract) => Object.assign({}, contract, { state: DECLARED })),
    };
  });
  return { exports, imports, interfaces, uses };
}
