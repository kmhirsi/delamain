import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const LINT_REASONS = 'docs/agents/accepted-lint-rules.json';

const LINT_CONFIGS = [
  '.oxlintrc.json',
  '.oxlintrc.jsonc',
  'oxlintrc.json',
  'oxlint.config.ts',
  ...['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((ext) => `eslint.config.${ext}`),
  ...['', '.json', '.js', '.cjs', '.yml', '.yaml'].map((ext) => `.eslintrc${ext}`),
  'biome.json',
  'biome.jsonc',
];
const WEAK = new Set(['off', 'allow', 'warn', 'info', 0, 1]);
const STRICT = new Set(['error', 'deny', 2]);
const EVERYWHERE = '';

const OPPOSITES = [
  ['import/no-named-export', 'import/no-default-export'],
  ['import/prefer-default-export', 'import/no-default-export'],
  ['vitest/no-importing-vitest-globals', 'vitest/prefer-importing-vitest-globals'],
  ['vitest/prefer-called-once', 'vitest/prefer-called-times'],
  ['vitest/prefer-to-be-truthy', 'vitest/prefer-strict-boolean-matchers'],
  ['vitest/prefer-to-be-falsy', 'vitest/prefer-strict-boolean-matchers'],
  ['no-ternary', 'unicorn/prefer-ternary'],
  ['oxc/no-async-await', 'promise/prefer-await-to-then'],
  ['oxc/no-optional-chaining', 'typescript/prefer-optional-chain'],
  ['oxc/no-rest-spread-properties', 'prefer-object-spread'],
  ['node/no-top-level-await', 'unicorn/prefer-top-level-await'],
  ['typescript/no-non-null-assertion', 'typescript/non-nullable-type-assertion-style'],
];
const CATEGORIES = {
  restriction: [
    'import/no-default-export',
    'oxc/no-async-await',
    'oxc/no-optional-chaining',
    'oxc/no-rest-spread-properties',
    'node/no-top-level-await',
    'typescript/no-non-null-assertion',
    'typescript/non-nullable-type-assertion-style',
  ],
  pedantic: ['unicorn/prefer-top-level-await'],
  nursery: ['typescript/prefer-optional-chain'],
};
const CATEGORY_OF = new Map(Object.entries(CATEGORIES).flatMap(([name, rules]) => rules.map((rule) => [rule, name])));

const require = createRequire(import.meta.url);

export const textIn = (root, name) => {
  const file = path.join(root, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

export const packageOf = (root) => JSON.parse(textIn(root, 'package.json') ?? '{}');

const plain = (rule) => rule.replace(/^eslint\//u, '').replace(/^@typescript-eslint\//u, 'typescript/');
const keyOf = (property) => String(property.key?.name ?? property.key?.value ?? '');
const propertiesOf = (node) => (node?.type === 'ObjectExpression' ? node.properties.filter((p) => p.key) : []);

export const valueOf = (node, key) => propertiesOf(node).find((p) => keyOf(p) === key)?.value;

function levelNode(node) {
  if (node?.type === 'ArrayExpression') {
    return levelNode(node.elements[0]);
  }
  return node?.type === 'ObjectExpression' ? levelNode(valueOf(node, 'level')) : node;
}

const levelOf = (node) => (node?.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : node?.value);

const isGroup = (value) => value.type === 'ObjectExpression' && !valueOf(value, 'level');

function entriesOf(node, prefix) {
  return propertiesOf(node).flatMap((property) => {
    const rule = `${prefix}${keyOf(property)}`;
    if (isGroup(property.value)) {
      return entriesOf(property.value, `${rule}/`);
    }
    const at = levelNode(property.value);
    return [{ rule, at, level: levelOf(at) }];
  });
}

const isWeak = ({ rule, level }) => WEAK.has(level) || (level === false && /(?:^|\/)recommended$/u.test(rule));

function scopeOf(node) {
  const files = valueOf(node, 'files') ?? valueOf(node, 'includes') ?? valueOf(node, 'include');
  const nodes = files?.type === 'ArrayExpression' ? files.elements : [files];
  return nodes
    .map((n) => n?.value)
    .filter(Boolean)
    .join(' ');
}

function levels(node, oxlint, scope = EVERYWHERE) {
  if (Array.isArray(node)) {
    return node.flatMap((child) => levels(child, oxlint, scope));
  }
  if (!node || typeof node !== 'object') {
    return [];
  }
  const own = scopeOf(node) || scope;
  const found = propertiesOf(node).flatMap((property) => {
    const key = keyOf(property);
    if (key === 'rules') {
      return entriesOf(property.value, '');
    }
    if (key === 'categories' && oxlint) {
      return entriesOf(property.value, 'category ');
    }
    const enabled = key === 'linter' ? valueOf(property.value, 'enabled') : null;
    return enabled?.value === false ? [{ rule: 'linter', at: enabled, level: 'disabled', weak: true }] : [];
  });
  const children = Object.entries(node).flatMap(([key, child]) => (key === 'type' ? [] : levels(child, oxlint, own)));
  const placed = found.map(({ weak, ...one }) => Object.assign(one, { scope: own, weak: weak ?? isWeak(one) }));
  return node.type === 'ObjectExpression' ? [...placed, ...children] : children;
}

const isScript = (name) => /\.[cm]?[jt]s$/u.test(name);

function treeOf(name, text) {
  const { parseSync } = require('oxc-parser');
  const { program, errors } = parseSync(isScript(name) ? name : 'config.js', isScript(name) ? text : `(${text}\n)`);
  if (errors.length > 0) {
    throw new Error(`cannot read ${name}: ${errors[0].message}`);
  }
  return program;
}

export function lintConfigs(root) {
  const found = LINT_CONFIGS.flatMap((name) => {
    const text = textIn(root, name);
    if (text === null) {
      return [];
    }
    const yaml = /\.ya?ml$/u.test(name) || (name === '.eslintrc' && !text.trimStart().startsWith('{'));
    return [{ name, tree: yaml ? null : treeOf(name, text) }];
  });
  const inline = packageOf(root).eslintConfig;
  return inline ? [...found, { name: 'package.json', tree: treeOf('package.json', JSON.stringify(inline)) }] : found;
}

const idOf = ({ rule, level, scope }) => `${rule} ${level}${scope ? ` (override ${scope})` : ''}`;

function oppositeOf(own, all) {
  const others = OPPOSITES.filter((pair) => pair.includes(plain(own.rule))).flat();
  return others.find((other) => {
    const set = all.filter((one) => one.scope === EVERYWHERE && plain(one.rule) === other);
    const category = `category ${CATEGORY_OF.get(other) ?? 'style'}`;
    const on = set.length > 0 ? set : all.filter((one) => one.rule === category);
    return other !== plain(own.rule) && on.length > 0 && on.every((one) => STRICT.has(one.level));
  });
}

const isReason = (one) => typeof one?.id === 'string' && typeof one.reason === 'string' && one.reason.trim() !== '';

export function lintReasons(root) {
  const text = textIn(root, LINT_REASONS);
  if (text === null) {
    return { reasons: [], note: null };
  }
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list) && list.every(isReason)) {
      return { reasons: list, note: null };
    }
  } catch {}
  return { reasons: [], note: `no reason counts: ${LINT_REASONS} cannot be read` };
}

function stateOf(reason, opposite) {
  if (reason !== undefined) {
    return ['accepted', { reason }];
  }
  return opposite ? ['left', { opposite }] : ['open', {}];
}

export function weakRules(configs, reasons) {
  const byId = new Map(reasons.map((one) => [one.id, one.reason]));
  const rules = configs.flatMap(({ name, tree }) => {
    const all = levels(tree, name.includes('oxlint'));
    return all
      .filter((one) => one.weak)
      .map((one) => {
        const id = idOf(one);
        const reason = byId.get(id);
        const other = reason === undefined ? oppositeOf(one, all) : undefined;
        const [state, more] = stateOf(reason, other);
        const { rule, level, scope } = one;
        return Object.assign({ id, rule, level: String(level), scope, file: name, state }, more);
      });
  });
  return [...new Map(rules.map((one) => [one.id, one])).values()];
}

const refuse = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};

function saveReasons(root, reasons) {
  const file = path.join(root, LINT_REASONS);
  mkdirSync(path.dirname(file), { recursive: true });
  const sorted = reasons.toSorted((a, b) => a.id.localeCompare(b.id));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

export function acceptRules(root, ids, reason, at) {
  const { reasons, note } = lintReasons(root);
  if (note) {
    refuse(`${LINT_REASONS} cannot be read: repair it first.`);
  }
  const known = new Set(weakRules(lintConfigs(root), []).map((one) => one.id));
  const gone = ids.find((id) => !known.has(id));
  if (ids.length === 0 || gone !== undefined) {
    refuse(gone === undefined ? 'Name a rule.' : `${gone} is not in the lint config any more.`);
  }
  const words = String(reason ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  if (!words) {
    refuse('Say why the rule is off.');
  }
  const taken = new Set(ids);
  const kept = reasons.filter((one) => known.has(one.id) && !taken.has(one.id));
  saveReasons(root, [...kept, ...[...taken].map((id) => ({ id, reason: words, at }))]);
}

export function reopenRule(root, id) {
  const { reasons } = lintReasons(root);
  if (!reasons.some((one) => one.id === id)) {
    refuse(`${id} has no reason to take back.`);
  }
  saveReasons(
    root,
    reasons.filter((one) => one.id !== id),
  );
}

export function turnOnRule(root, id) {
  let turned = 0;
  for (const { name, tree } of lintConfigs(root).filter((one) => one.name !== 'package.json')) {
    const spots = levels(tree, name.includes('oxlint')).filter((one) => one.weak && idOf(one) === id);
    const shift = isScript(name) ? 0 : 1;
    let text = textIn(root, name);
    for (const { at, level } of spots.toSorted((a, b) => b.at.start - a.at.start)) {
      const flag = level === false || level === 'disabled';
      const quote = isScript(name) ? "'" : '"';
      const strict = flag ? 'true' : `${quote}error${quote}`;
      text = `${text.slice(0, at.start - shift)}${strict}${text.slice(at.end - shift)}`;
      turned += 1;
    }
    if (spots.length > 0) {
      writeFileSync(path.join(root, name), text);
    }
  }
  if (turned === 0) {
    refuse(`Delamain cannot turn on ${id} by itself: change it in the lint config.`);
  }
}
