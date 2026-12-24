import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { configOf, result } from '../registry/shared.mjs';
import { scanSuppressions } from '../suppressions.mjs';
import { STANDARDS_PROMPT } from './standards.mjs';

const STANDARDS_FIX = { prompt: STANDARDS_PROMPT };

export const STANDARDS = ['docs/agents/coding-standards.md', 'docs/coding-standards.md', 'CODING_STANDARDS.md'];
const LISTED = 5;

const require = createRequire(import.meta.url);

const read = (root, name) => {
  const file = path.join(root, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

const packageOf = (root) => JSON.parse(read(root, 'package.json') ?? '{}');

const SCRIPT_CALL =
  /^(?:(?:npm|pnpm|yarn|bun)(?:\s+(?:run|run-script))?|node\s+--run)(?:\s+(?:-s|--silent))*\s+([\w:.-]+)/u;
const CHECK_RUNNER = /\bcheck\.mjs\b|\bdelamain\s+check\b/u;
const GLOB_RUNNER = /\b(?:run-p|run-s|npm-run-all)\b/u;

function matching(scripts, pattern) {
  const source = pattern.split('*').map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, '\\$&'));
  const re = new RegExp(`^${source.join('.*')}$`, 'u');
  return Object.keys(scripts).filter((name) => re.test(name));
}

function called(command, scripts) {
  if (CHECK_RUNNER.test(command)) {
    const only = /--only[\s=]+([\w:,-]+)/u.exec(command)?.[1].split(',');
    const names = matching(scripts, 'check:*').filter((name) => !only || only.includes(name.slice('check:'.length)));
    return { names, extra: '' };
  }
  if (GLOB_RUNNER.test(command)) {
    const words = command.split(/\s+/u).slice(1);
    return { names: words.flatMap((word) => matching(scripts, word.replaceAll(/["']/gu, ''))), extra: '' };
  }
  const found = SCRIPT_CALL.exec(command);
  const name = found?.[1] === 't' ? 'test' : found?.[1];
  if (!name || !Object.hasOwn(scripts, name)) {
    return { names: [], extra: '' };
  }
  return { names: [name], extra: command.split(/\s--\s/u)[1] ?? '' };
}

function leaves(command, scripts, seen = new Set()) {
  return command
    .split(/&&|\|\||;|\|/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const { names, extra } = called(part, scripts);
      const fresh = names.filter((name) => !seen.has(name));
      if (names.length === 0) {
        return [part];
      }
      return fresh.flatMap((name) =>
        leaves(String(scripts[name]), scripts, new Set([...seen, name])).map((leaf) => `${leaf} ${extra}`.trim()),
      );
    });
}

function gateLeaves(root) {
  const checks = [configOf(root)?.swarm?.checks ?? []].flat().filter((c) => typeof c === 'string');
  const scripts = packageOf(root).scripts ?? {};
  return checks.flatMap((command) => leaves(command, scripts));
}

export const GATE_PATTERNS = {
  format:
    /\b(?:prettier\b.*\s(?:--check|-c|--list-different|-l)\b|oxfmt\b.*--check|biome\s+(?:check|ci|format)\b|dprint\s+check|ruff\s+format\b.*--(?:check|diff)|black\b.*--check|cargo\s+fmt\b.*--check|gofmt\b|gofumpt\b|golangci-lint\s+fmt\b.*--diff|clang-format\b.*--dry-run|buf\s+format\b.*--exit-code|dotnet\s+format\b)/u,
  lint: /(?:^|[\s/])(?:oxlint|eslint|xo|clang-tidy)(?=\s|$)|(?:^|[\s/])golangci-lint\s+run\b|\bbiome\s+(?:lint|check|ci)\b|\bruff\s+check\b|\bcargo\s+clippy\b|\bbuf\s+lint\b/u,
  tests:
    /\bnode\b.*\s--test(?![-\w])|\bnode\s+(?:\S*[/\\])?test-unit\.mjs\s+--all\b|(?:^|[\s/])(?:vitest|jest|mocha|ava|tap|pytest|ctest)(?=\s|$)|\b(?:playwright|cargo|go|bun|deno|dotnet)\s+test\b|\bcargo\s+nextest\s+run\b/u,
  types: /(?:^|[\s/])(?:tsc|vue-tsc|tsgo|mypy|pyright|svelte-check)(?=\s|$)|--type-?check\b|\bastro\s+check\b/u,
};

const typed = (root) =>
  existsSync(path.join(root, 'tsconfig.json')) ||
  /^[^/\n]*"checkJs"\s*:\s*true/mu.test(read(root, 'jsconfig.json') ?? '');

export const GATE_EXAMPLES = [
  [
    'Cargo.toml',
    { format: 'cargo fmt --all --check', lint: 'cargo clippy --all-targets -- -D warnings', tests: 'cargo test' },
  ],
  ['go.mod', { format: 'golangci-lint fmt --diff', lint: 'golangci-lint run', tests: 'go test ./...' }],
  ['pyproject.toml', { format: 'ruff format --check .', lint: 'ruff check .', tests: 'pytest', types: 'mypy .' }],
  [
    'package.json',
    { format: 'prettier --check .', lint: 'oxlint --deny-warnings .', tests: 'node --test', types: 'tsc --noEmit' },
  ],
];

export function gateExamples(root, kinds) {
  const [, node] = GATE_EXAMPLES.at(-1);
  const found = GATE_EXAMPLES.filter(([file]) => existsSync(path.join(root, file))).map(([, own]) => own);
  const sets = found.length > 0 ? found : [node];
  return kinds.flatMap((kind) => {
    const own = [...new Set(sets.map((set) => set[kind]).filter(Boolean))];
    return own.length > 0 ? own : [node[kind]];
  });
}

function gatesCover(root) {
  if (!configOf(root)) {
    return result('skip', 'no board config');
  }
  const programs = gateLeaves(root);
  const wanted = Object.keys(GATE_PATTERNS).filter((kind) => kind !== 'types' || typed(root));
  const missing = wanted.filter((kind) => !programs.some((program) => GATE_PATTERNS[kind].test(program)));
  const sample = gateExamples(root, missing)
    .map((command) => JSON.stringify(command))
    .join(', ');
  return missing.length > 0
    ? result('fail', `swarm.checks does not cover: ${missing.join(', ')} (for example ${sample})`, {
        prompt: `Choose the gates of this repo: add commands to swarm.checks in docs/agents/board.json so they cover ${missing.join(', ')}, for example ${sample}. Use the scripts or tools the repo already has.`,
      })
    : result('pass', `swarm.checks covers ${wanted.join(', ')}`);
}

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

const keyOf = (property) => String(property.key?.name ?? property.key?.value ?? '');
const propertiesOf = (node) => (node?.type === 'ObjectExpression' ? node.properties.filter((p) => p.key) : []);
const valueOf = (node, key) => propertiesOf(node).find((p) => keyOf(p) === key)?.value;

function severity(node) {
  if (node?.type === 'ArrayExpression') {
    return severity(node.elements[0]);
  }
  if (node?.type === 'ObjectExpression') {
    return severity(valueOf(node, 'level'));
  }
  return node?.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : node?.value;
}

function weakEntries(node, prefix) {
  return propertiesOf(node).flatMap((property) => {
    const name = `${prefix}${keyOf(property)}`;
    const { value } = property;
    if (keyOf(property) === 'recommended' && value.value === false) {
      return [`${name} false`];
    }
    if (value.type === 'ObjectExpression' && !valueOf(value, 'level')) {
      return weakEntries(value, `${name}/`);
    }
    const level = severity(value);
    return WEAK.has(level) ? [`${name} ${level}`] : [];
  });
}

function scopeOf(node) {
  const files = valueOf(node, 'files') ?? valueOf(node, 'includes') ?? valueOf(node, 'include');
  const nodes = files?.type === 'ArrayExpression' ? files.elements : [files];
  return nodes
    .map((n) => n?.value)
    .filter(Boolean)
    .join(' ');
}

function weakened(node, oxlint, scope = '') {
  if (Array.isArray(node)) {
    return node.flatMap((child) => weakened(child, oxlint, scope));
  }
  if (!node || typeof node !== 'object') {
    return [];
  }
  const own = scopeOf(node) || scope;
  const where = own ? ` (override ${own})` : '';
  const found = propertiesOf(node).flatMap((property) => {
    const key = keyOf(property);
    if (key === 'rules') {
      return weakEntries(property.value, '').map((entry) => `${entry}${where}`);
    }
    if (key === 'categories' && oxlint) {
      return weakEntries(property.value, 'category ').map((entry) => `${entry}${where}`);
    }
    if (key === 'linter' && valueOf(property.value, 'enabled')?.value === false) {
      return [`linter disabled${where}`];
    }
    return [];
  });
  const children = Object.entries(node).flatMap(([key, child]) => (key === 'type' ? [] : weakened(child, oxlint, own)));
  return node.type === 'ObjectExpression' ? [...found, ...children] : children;
}

function treeOf(name, text) {
  const script = /\.[cm]?[jt]s$/u.test(name);
  const { parseSync } = require('oxc-parser');
  const { program, errors } = parseSync(script ? name : 'config.js', script ? text : `(${text}\n)`);
  if (errors.length > 0) {
    throw new Error(`cannot read ${name}: ${errors[0].message}`);
  }
  return program;
}

function lintConfigs(root) {
  const found = LINT_CONFIGS.flatMap((name) => {
    const text = read(root, name);
    if (text === null) {
      return [];
    }
    const yaml = /\.ya?ml$/u.test(name) || (name === '.eslintrc' && !text.trimStart().startsWith('{'));
    return [{ name, tree: yaml ? null : treeOf(name, text) }];
  });
  const inline = packageOf(root).eslintConfig;
  return inline ? [...found, { name: 'package.json', tree: treeOf('package.json', JSON.stringify(inline)) }] : found;
}

const LINTERS = [
  { re: /(?:^|[\s/])oxlint(?=\s|$)/u, deny: /--deny-warnings\b|--max-warnings[\s=]+0\b/u, flag: '--deny-warnings' },
  { re: /(?:^|[\s/])eslint(?=\s|$)/u, deny: /--max-warnings[\s=]+0\b/u, flag: '--max-warnings 0' },
  { re: /\bbiome\s+(?:lint|check|ci)\b/u, deny: /--error-on-warnings\b/u, flag: '--error-on-warnings' },
  { re: /\bcargo\s+clippy\b/u, deny: /\s(?:-D|--deny)[\s=]*warnings\b/u, flag: '-- -D warnings' },
];

const lints = (programs) => programs.filter((program) => LINTERS.some(({ re }) => re.test(program)));

function lintPrograms(root) {
  const gates = lints(gateLeaves(root));
  if (gates.length > 0) {
    return gates;
  }
  const scripts = packageOf(root).scripts ?? {};
  const names = [...matching(scripts, 'check:*'), ...matching(scripts, 'lint')];
  return lints(names.flatMap((name) => leaves(String(scripts[name]), scripts)));
}

const deniesByConfig = (configs) =>
  configs.some(({ tree }) => {
    const options = valueOf(tree?.body[0]?.expression?.expression ?? tree?.body[0]?.expression, 'options');
    return valueOf(options, 'denyWarnings')?.value === true || valueOf(options, 'maxWarnings')?.value === 0;
  });

function lintStrict(root) {
  const configs = lintConfigs(root);
  const programs = lintPrograms(root);
  if (configs.length === 0 && programs.length === 0) {
    return result('skip', 'no linter');
  }
  const weak = configs.flatMap(({ name, tree }) => weakened(tree, name.includes('oxlint')));
  const byConfig = deniesByConfig(configs.filter(({ name }) => name.includes('oxlint')));
  const lax = programs.flatMap((program) =>
    LINTERS.filter(
      ({ re, deny, flag }) => re.test(program) && !deny.test(program) && !(byConfig && flag === '--deny-warnings'),
    ).map(({ flag }) => `warnings not denied, add ${flag}: ${program}`),
  );
  const problems = [...(weak.length > 0 ? [`weakened: ${weak.join(', ')}`] : []), ...new Set(lax)];
  if (problems.length > 0) {
    const listed = existsSync(path.join(root, 'package.json')) ? 'package.json' : 'docs/agents/board.json';
    const open = weak.length > 0 ? configs[0].name : listed;
    return result('fail', problems.join('; '), { open });
  }
  const unread = configs.filter(({ tree }) => !tree).map(({ name }) => name);
  if (unread.length > 0) {
    return result('warn', `cannot read ${unread.join(', ')}`, { open: unread[0] });
  }
  return programs.length > 0
    ? result('pass', 'no weakened rule, warnings denied')
    : result('warn', 'no lint command denies warnings', STANDARDS_FIX);
}

function suppressions(root) {
  if (configOf(root)?.health?.suppressions !== true) {
    return result('skip', 'off: set health.suppressions to true in docs/agents/board.json to check');
  }
  let hits;
  try {
    hits = scanSuppressions(root);
  } catch (error) {
    if (/not a git repository/u.test(String(error.stderr ?? error.message))) {
      return result('pass', 'no tracked file: not a git repository');
    }
    throw error;
  }
  if (hits.length === 0) {
    return result('pass', 'no suppression or comment');
  }
  const shown = hits.slice(0, LISTED).map(({ file, line }) => `${file}:${line}`);
  const more = hits.length > LISTED ? ` and ${hits.length - LISTED} more` : '';
  return result('fail', `${hits.length} found: ${shown.join(', ')}${more}`, { open: hits[0].file });
}

function codingStandardsDoc(root) {
  const found = STANDARDS.find((file) => existsSync(path.join(root, file)));
  return found ? result('pass', found) : result('warn', 'no coding standards doc', STANDARDS_FIX);
}

const check = (id, title, run, blocking = false) => ({ id, group: 'gates', title, blocking, run });

export const cheatingChecks = [
  check('gates-cover', 'Gates cover format, lint, tests and types', gatesCover),
  check('lint-strict', 'Lint rules not weakened', lintStrict),
  check('coding-standards-doc', 'Coding standards doc', codingStandardsDoc),
  check('suppressions', 'No suppressions or comments', suppressions, true),
];
