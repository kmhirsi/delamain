import { existsSync } from 'node:fs';
import path from 'node:path';
import { configOf, result } from '../registry/shared.mjs';
import { scanSuppressions } from '../suppressions.mjs';
import { lintConfigs, lintReasons, packageOf, textIn, valueOf, weakRules } from './lint-rules.mjs';
import { STANDARDS_PROMPT } from './standards.mjs';

const STANDARDS_FIX = { prompt: STANDARDS_PROMPT };

export const STANDARDS = ['docs/agents/coding-standards.md', 'docs/coding-standards.md', 'CODING_STANDARDS.md'];
const LISTED = 5;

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

export const GATE_RULES = {
  format:
    /\b(?:prettier\b.*\s(?:--check|-c|--list-different|-l)\b|oxfmt\b.*--check|biome\s+(?:check|ci|format)\b|dprint\s+check|ruff\s+format\b.*--(?:check|diff)|black\b.*--check|cargo\s+fmt\b.*--check|gofmt\b|gofumpt\b|golangci-lint\s+fmt\b.*--diff|clang-format\b.*--dry-run|buf\s+format\b.*--exit-code|dotnet\s+format\b)/u,
  lint: /(?:^|[\s/])(?:oxlint|eslint|xo|clang-tidy)(?=\s|$)|(?:^|[\s/])golangci-lint\s+run\b|\bbiome\s+(?:lint|check|ci)\b|\bruff\s+check\b|\bcargo\s+clippy\b|\bbuf\s+lint\b/u,
  tests:
    /\bnode\b.*\s--test(?![-\w])|\bnode\s+(?:\S*[/\\])?test-unit\.mjs\s+--all\b|(?:^|[\s/])(?:vitest|jest|mocha|ava|tap|pytest|ctest)(?=\s|$)|\b(?:playwright|cargo|go|bun|deno|dotnet)\s+test\b|\bcargo\s+nextest\s+run\b/u,
  types: /(?:^|[\s/])(?:tsc|vue-tsc|tsgo|mypy|pyright|svelte-check)(?=\s|$)|--type-?check\b|\bastro\s+check\b/u,
};

const typed = (root) =>
  existsSync(path.join(root, 'tsconfig.json')) ||
  /^[^/\n]*"checkJs"\s*:\s*true/mu.test(textIn(root, 'jsconfig.json') ?? '');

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
  const wanted = Object.keys(GATE_RULES).filter((kind) => kind !== 'types' || typed(root));
  const missing = wanted.filter((kind) => !programs.some((program) => GATE_RULES[kind].test(program)));
  const sample = gateExamples(root, missing)
    .map((command) => JSON.stringify(command))
    .join(', ');
  return missing.length > 0
    ? result('fail', `swarm.checks does not cover: ${missing.join(', ')} (for example ${sample})`, {
        prompt: `Choose the gates of this repo: add commands to swarm.checks in docs/agents/board.json so they cover ${missing.join(', ')}, for example ${sample}. Use the scripts or tools the repo already has.`,
      })
    : result('pass', `swarm.checks covers ${wanted.join(', ')}`);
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

function rulesText(rules, open) {
  if (rules.length === 0) {
    return null;
  }
  const off = rules.every((one) => one.level === 'off') ? 'off' : 'off or weaker';
  const accepted = rules.filter((one) => one.state === 'accepted').length;
  const left = rules.length - accepted - open.length;
  const names = open.slice(0, LISTED).map((one) => one.id);
  const more = open.length > LISTED ? ` and ${open.length - LISTED} more` : '';
  return [
    `${rules.length} ${rules.length === 1 ? 'rule is' : 'rules are'} ${off}`,
    ...(accepted > 0 ? [`${accepted} with a reason you accepted`] : []),
    ...(left > 0 ? [`${left} left out: the opposite rule is on`] : []),
    ...(open.length > 0 ? [`${open.length} waiting for a reason (${names.join(', ')}${more})`] : []),
  ].join(', ');
}

function lintStrict(root) {
  const configs = lintConfigs(root);
  const programs = lintPrograms(root);
  if (configs.length === 0 && programs.length === 0) {
    return result('skip', 'no linter');
  }
  const { reasons, note } = lintReasons(root);
  const rules = weakRules(configs, reasons);
  const open = rules.filter((one) => one.state === 'open');
  const byConfig = deniesByConfig(configs.filter(({ name }) => name.includes('oxlint')));
  const lax = programs.flatMap((program) =>
    LINTERS.filter(
      ({ re, deny, flag }) => re.test(program) && !deny.test(program) && !(byConfig && flag === '--deny-warnings'),
    ).map(({ flag }) => `warnings not denied, add ${flag}: ${program}`),
  );
  const problems = [rulesText(rules, open), note, ...new Set(lax)].filter(Boolean);
  const more = rules.length > 0 ? { rules } : {};
  if (open.length > 0 || lax.length > 0) {
    const listed = existsSync(path.join(root, 'package.json')) ? 'package.json' : 'docs/agents/board.json';
    const fix = { open: open.length > 0 ? configs[0].name : listed };
    const status = lax.length > 0 ? 'fail' : 'warn';
    return { ...result(status, problems.join('; '), fix), ...more, ...(lax.length > 0 ? { lax } : {}) };
  }
  const unread = configs.filter(({ tree }) => !tree).map(({ name }) => name);
  if (unread.length > 0) {
    return result('warn', `cannot read ${unread.join(', ')}`, { open: unread[0] });
  }
  const last =
    programs.length > 0
      ? result('pass', `${rules.length > 0 ? problems.join('; ') : 'no weakened rule'}, warnings denied`)
      : result('warn', 'no lint command denies warnings', STANDARDS_FIX);
  return { ...last, ...more };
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
