import path from 'node:path';
import { TEST_NAME } from './map-reader.mjs';
import { ALL_NAMES, PYTHON, isPythonTest, parsePython, pythonResolver } from './architecture-python.mjs';
import { isConfigFile, jsResolver } from './architecture-resolve.mjs';
import { NATIVE, PAGE, isNativeTest, nativeResolver, parseNative } from './architecture-native.mjs';
import { readAhead } from './read-ahead.mjs';
import { digestOf, readCache } from './read-cache.mjs';

export { ALL_NAMES };
export const NO_PART_USES = 'No part uses it';
export const DECLARED = 'declared';
const JS_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const COMPONENT = /\.(?:vue|svelte|astro)$/iu;
const SCRIPT = /<script\b(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/script>/giu;
const FRONTMATTER = /^\s*---\r?\n(?<body>[\s\S]*?)\r?\n---/u;

export const isReadable = (file) => JS_TS.test(file) || COMPONENT.test(file) || PYTHON.test(file) || NATIVE.test(file);
export const isRead = (file) => isReadable(file) || PAGE.test(file);
export const isTestFile = (file) =>
  TEST_NAME.test(path.posix.basename(file)) || isPythonTest(file) || isNativeTest(file);

const nameOf = (node) => (node?.type === 'Literal' ? String(node.value) : (node?.name ?? null));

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

function declaredNames(declaration) {
  if (!declaration) {
    return [];
  }
  if (declaration.type === 'VariableDeclaration') {
    return declaration.declarations.flatMap((one) => patternNames(one.id));
  }
  return declaration.id ? [declaration.id.name] : [];
}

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

function paramCount(declaration) {
  const functions = (declaration?.declarations ?? [declaration]).map((one) => (one?.init ? one.init : one));
  return functions.reduce((sum, one) => sum + (one?.params?.length ?? 0), 0);
}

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

const SCRIPT_JOINS = new Set(['join', 'resolve']);

function textOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return node?.type === 'TemplateLiteral' ? (node.quasis[0]?.value?.cooked ?? null) : null;
}

const routeOf = (text) => {
  const route = text?.split('?')[0];
  return route && /^\/[\w./-]*$/u.test(route) && route.length > 1 ? route : null;
};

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

function resolverOf(tracked, texts, parsed) {
  const js = jsResolver({ tracked, texts });
  const python = pythonResolver(tracked);
  const native = nativeResolver({ tracked, texts, parsed });
  const pick = (file) => {
    if (PYTHON.test(file)) {
      return python;
    }
    return NATIVE.test(file) || PAGE.test(file) ? native : js;
  };
  return {
    module: (file, source) => pick(file).module(file, source),
    imports: (file, one) => pick(file).imports(file, one),
  };
}

function offered(file, parsed, resolver, seen = new Set()) {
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
      const target = resolver.module(file, pass.source);
      if (target) {
        offered(target, parsed, resolver, seen).forEach((name) => names.add(name));
      }
    }
  }
  return names;
}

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
  const byStem = new Map();
  for (const file of own.keys()) {
    const { dir, name, base } = path.posix.parse(file);
    const key = `${dir}/${name}`;
    if (!byStem.has(key) && !TEST_NAME.test(base)) {
      byStem.set(key, file);
    }
  }
  for (const [file, part] of own) {
    const { dir, base } = path.posix.parse(file);
    const match = TEST_NAME.exec(base);
    if (match) {
      const tested = byStem.get(`${dir}/${match.groups.stem}`);
      result.set(file, tested ? own.get(tested) : part);
    }
  }
  return result;
}

function importsOf(parsed, resolver, partOf) {
  const out = new Map();
  for (const [file, info] of parsed) {
    for (const one of info.imports) {
      for (const found of resolver.imports(file, one)) {
        const taken = found.names ?? one.names;
        const target = found.target ?? null;
        const key = target || found.package ? `${file}\n${target}\n${found.package ?? ''}` : out.size;
        const kept = out.get(key);
        if (kept) {
          kept.names = [...new Set([...kept.names, ...(taken.length === 0 ? [ALL_NAMES] : taken)])];
          continue;
        }
        out.set(key, {
          file,
          part: partOf.get(file) ?? null,
          target,
          targetPart: target ? (partOf.get(target) ?? null) : null,
          package: found.package ?? null,
          builtin: found.builtin ?? false,
          names: [...new Set(taken.length === 0 ? [ALL_NAMES] : taken)],
        });
      }
    }
  }
  return [...out.values()];
}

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
  const serving = new Map([...parsed.values()].flatMap((info) => [...info.fetched].map((route) => [route, []])));
  for (const [file, info] of parsed) {
    if (info.fetched.size === 0 && !isTestFile(file)) {
      for (const name of info.named) {
        serving.get(name)?.push(file);
      }
    }
  }
  const byName = new Map();
  for (const file of tracked) {
    const base = path.posix.basename(file);
    if (byName.has(base)) {
      byName.get(base).push(file);
    } else {
      byName.set(base, [file]);
    }
  }
  for (const [file, info] of parsed) {
    for (const other of [...info.fetched].flatMap((route) => serving.get(route))) {
      add(file, other);
    }
    const spawns = info.imports.some((one) => one.source === 'node:child_process' || one.source === 'child_process');
    for (const raw of spawns ? info.scripts : []) {
      const script = path.posix.normalize(raw).replace(/^(\.\.?\/)+/u, '');
      const named = byName.get(path.posix.basename(script)) ?? [];
      const hits = named.filter((one) => (one === script || one.endsWith(`/${script}`)) && one !== file);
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

function fineUses(imports) {
  const found = new Map();
  for (const one of imports) {
    if (isTestFile(one.file) || !one.target || !one.part || !one.targetPart || one.part === one.targetPart) {
      continue;
    }
    const key = `${one.file}\n${one.target}`;
    const kept = found.get(key) ?? { user: one.part, userFile: one.file, part: one.targetPart, file: one.target };
    found.set(key, { ...kept, names: [...new Set([...(kept.names ?? []), ...one.names])] });
  }
  return [...found.values()];
}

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

function scriptsOf(file, text) {
  const blocks = [...text.matchAll(SCRIPT)]
    .filter((match) => !/\bsrc\s*=/u.test(match.groups.attrs))
    .map((match) => ({ ts: /lang\s*=\s*["']?ts/u.test(match.groups.attrs), body: match.groups.body }));
  const front = file.endsWith('.astro') ? FRONTMATTER.exec(text)?.groups.body : null;
  return front ? [{ ts: true, body: front }, ...blocks] : blocks;
}

function readComponent(parser, file, text) {
  const into = {
    own: [],
    passed: [],
    imports: [],
    params: 0,
    fetched: new Set(),
    named: new Set(),
    scripts: new Set(),
  };
  for (const block of scriptsOf(file, text)) {
    const one = parseFile(parser, block.ts ? 'component.ts' : 'component.js', block.body);
    if (one) {
      into.imports.push(...one.imports);
      into.passed.push(...one.passed);
      one.fetched.forEach((route) => into.fetched.add(route));
      one.named.forEach((route) => into.named.add(route));
    }
  }
  into.own.push('default');
  return into;
}

export function readOne(parser, file) {
  if (file.text == null || !isRead(file.path)) {
    return null;
  }
  if (PYTHON.test(file.path)) {
    return parsePython(file.text, file.path);
  }
  if (NATIVE.test(file.path) || PAGE.test(file.path)) {
    return parseNative(file.text, file.path);
  }
  if (!parser) {
    return null;
  }
  return COMPONENT.test(file.path)
    ? readComponent(parser, file.path, file.text)
    : parseFile(parser, file.path, file.text);
}

const NO_PARSER = {};
const readings = new WeakMap();

function readingsOf(parser) {
  const key = parser ?? NO_PARSER;
  if (!readings.has(key)) {
    readings.set(key, readCache());
  }
  return readings.get(key);
}

const readingKey = (file) => `${file.path}\n${digestOf(file.text)}`;

export async function fillReadings(parser, files) {
  const kept = readingsOf(parser);
  const open = files.filter((file) => file.text != null && !kept.has(readingKey(file)));
  const infos = await readAhead(open);
  infos?.forEach((info, at) => kept.get(readingKey(open[at]), () => info));
}

export function usesOf({ files, parts, parser, configs = new Map() }) {
  const tracked = new Set([...files.map((file) => file.path), ...configs.keys()]);
  const texts = new Map(
    files.filter((file) => file.text != null && isConfigFile(file.path)).map((file) => [file.path, file.text]),
  );
  configs.forEach((text, file) => texts.set(file, text));
  const parsed = new Map();
  const resolver = resolverOf(tracked, texts, parsed);
  const partOf = partsOf(files, parts);
  const kept = readingsOf(parser);
  kept.begin();
  for (const file of files) {
    const info = file.text == null ? null : kept.get(readingKey(file), () => readOne(parser, file));
    if (info) {
      parsed.set(file.path, info);
    }
  }
  const imports = [...importsOf(parsed, resolver, partOf), ...routeAndScriptLinks(parsed, tracked, partOf)];
  const interfaceOf = new Map(parts.map((part) => [part.name, part.interfaceFiles ?? []]));
  const fine = fineUses(imports);
  const uses = rollUp(fine, interfaceOf);
  const importers = new Map();
  for (const { target } of imports) {
    importers.set(target, (importers.get(target) ?? 0) + 1);
  }
  const exports = [...parsed.keys()].map((file) => ({
    file,
    part: partOf.get(file) ?? null,
    names: [...offered(file, parsed, resolver)].toSorted(),
    own: parsed.get(file).own.length,
    params: parsed.get(file).params,
    importers: importers.get(file) ?? 0,
  }));
  const interfaces = parts.map((part) => {
    const interfaceFiles = part.interfaceFiles ?? [];
    const reliedOnBy = [...new Set(fine.filter((use) => use.part === part.name).map((use) => use.user))];
    const names = interfaceFiles.flatMap((file) =>
      namesOfInterface(
        file,
        offered(file, parsed, resolver),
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
