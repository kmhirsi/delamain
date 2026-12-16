// The stacks Delamain knows, and how well it supports a repo by the languages it is made of (docs/STACKS.md).
// A standards pack names the tools that gate one language: format, lint, types, tests, coverage and security. A pack
// is verified when a fixture repo for it (`fixtures/stacks/<pack>/`) proves in CI, on Linux, Windows and macOS, that
// every gate runs and fails when it should. Pure: no files, no processes. The passport and Health read it.

/** The gates of a standards pack, in the order a person reads them. */
export const GATES = ['format', 'lint', 'types', 'tests', 'coverage', 'security'];

/** The words of each gate. */
export const GATE_NAMES = {
  format: 'Format',
  lint: 'Lint',
  types: 'Types',
  tests: 'Tests',
  coverage: 'Coverage',
  security: 'Security',
};

/** The least share of the code files a language needs to count toward the support of a repo. */
export const LEAST_SHARE = 0.1;

/** The support levels of a repo, best first. */
export const LEVELS = {
  supported: {
    label: 'Supported',
    words: 'Every language of the repo has a verified standards pack: every check runs.',
  },
  best: {
    label: 'Best effort',
    words: 'The checks of every repo run. Checks for a language with no verified pack do not.',
  },
  unsupported: {
    label: 'Unsupported',
    words: 'Delamain cannot build or check this repo from the command line.',
  },
};

/**
 * The standards packs. `languages` are the languages the pack checks; `companions` are languages it checks beside
 * them (a web page's HTML and CSS), only in a repo that has one of its `languages`.
 * `checks` are the commands that run the gates in a fixture repo of the pack, with its tools on the path.
 * @type {{ id: string, name: string, languages: string[], companions?: string[], verified: boolean,
 *   checks?: Partial<Record<'format' | 'lint' | 'types' | 'tests' | 'coverage' | 'security', string>>,
 *   tools: Partial<Record<'format' | 'lint' | 'types' | 'tests' | 'coverage' | 'security', string>> }[]}
 */
export const PACKS = [
  {
    id: 'typescript',
    name: 'TypeScript',
    languages: ['TypeScript'],
    companions: ['HTML', 'CSS', 'Vue', 'Svelte'],
    verified: true,
    checks: {
      format: 'prettier --check .',
      lint: 'oxlint --deny-warnings .',
      types: 'tsc -p tsconfig.json',
      tests: 'vitest run --globals',
      coverage:
        'vitest run --globals -t covered --coverage.enabled --coverage.provider=v8 --coverage.thresholds.lines=90',
      security: 'osv-scanner scan source --lockfile package-lock.json',
    },
    tools: {
      format: 'Prettier',
      lint: 'oxlint',
      types: 'tsc --noEmit (strict)',
      tests: 'Vitest, Playwright',
      coverage: 'V8 to lcov',
      security: 'osv-scanner',
    },
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    languages: ['JavaScript'],
    companions: ['HTML', 'CSS', 'Vue', 'Svelte'],
    verified: true,
    checks: {
      format: 'prettier --check .',
      lint: 'oxlint --deny-warnings .',
      types: 'tsc -p jsconfig.json',
      tests: 'node --test',
      coverage: 'node --test --experimental-test-coverage --test-coverage-lines=90 --test-name-pattern=covered',
      security: 'osv-scanner scan source --lockfile package-lock.json',
    },
    tools: {
      format: 'Prettier',
      lint: 'oxlint',
      types: 'tsc --checkJs (JSDoc)',
      tests: 'node --test',
      coverage: 'V8 to lcov',
      security: 'osv-scanner',
    },
  },
  {
    id: 'python',
    name: 'Python',
    languages: ['Python'],
    verified: true,
    checks: {
      format: 'python -m ruff format --check .',
      lint: 'python -m ruff check .',
      types: 'python -m mypy .',
      tests: 'python -m pytest -q -p no:cacheprovider',
      coverage: 'python -m pytest -q -p no:cacheprovider -k covered --cov=calc --cov-fail-under=90',
      security: 'python -m pip_audit -r requirements.txt --no-deps --disable-pip --progress-spinner off',
    },
    tools: {
      format: 'ruff format',
      lint: 'ruff check',
      types: 'mypy',
      tests: 'pytest',
      coverage: 'coverage.py (pytest-cov)',
      security: 'pip-audit',
    },
  },
  {
    id: 'go',
    name: 'Go',
    languages: ['Go'],
    verified: false,
    tools: {
      format: 'gofmt, goimports',
      lint: 'golangci-lint',
      types: 'the compiler',
      tests: 'go test -race',
      coverage: 'go test -cover',
      security: 'govulncheck',
    },
  },
  {
    id: 'rust',
    name: 'Rust',
    languages: ['Rust'],
    verified: false,
    tools: {
      format: 'rustfmt',
      lint: 'clippy -D warnings',
      types: 'the compiler',
      tests: 'cargo nextest',
      coverage: 'cargo llvm-cov',
      security: 'cargo deny',
    },
  },
  {
    id: 'cpp',
    name: 'C++',
    languages: ['C++', 'C'],
    verified: false,
    tools: {
      format: 'clang-format',
      lint: 'clang-tidy',
      types: '-Wall -Werror',
      tests: 'GoogleTest with ctest',
      coverage: 'llvm-cov',
      security: 'ASan and UBSan',
    },
  },
  {
    id: 'protobuf',
    name: 'Protocol Buffers',
    languages: ['Protocol Buffers'],
    verified: false,
    tools: { format: 'buf format', lint: 'buf lint', types: 'buf breaking' },
  },
];

/** The checks that run on every repo Delamain opens, whatever it is made of. */
export const EVERYWHERE = [
  { id: 'secrets', name: 'Secrets', tool: 'gitleaks' },
  { id: 'dependencies', name: 'Known vulnerabilities', tool: 'osv-scanner' },
  { id: 'suppressions', name: 'Suppressions', tool: 'comment patterns' },
  { id: 'coverage', name: 'Coverage', tool: 'an lcov or Cobertura report' },
  { id: 'ci', name: 'CI state', tool: 'the CI runs' },
  { id: 'docs', name: 'Docs and board', tool: 'the README, docs and the board' },
];

/** The languages whose code builds only inside a GUI tool. */
const GUI_ONLY = new Set(['LabVIEW', 'Simulink', 'Scratch']);

const BY_LANGUAGE = new Map(PACKS.flatMap((pack) => pack.languages.map((language) => [language, pack])));

/** The pack that checks `language`, or null. A companion language has no pack of its own. */
export const packOf = (language) => BY_LANGUAGE.get(language) ?? null;

const percent = (share) => `${Math.max(1, Math.round(share * 100))}%`;

/** The words that join names: "Go", "Go and Rust", "Go, Rust and C". */
const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * The support of a repo made of `languages`, each with its share of the code files (all of them, not the largest
 * few). `git` is false for a folder that is no git repo.
 * @param {{ languages: { name: string, share: number }[], git?: boolean }} repo
 * @returns {{ level: 'supported' | 'best' | 'unsupported', label: string, reason: string,
 *   languages: { name: string, share: number, counted: boolean, level: 'supported' | 'best' | 'unsupported',
 *     pack: { id: string, name: string, verified: boolean, tools: Record<string, string> } | null }[],
 *   notRunning: { language: string, why: string }[], everywhere: typeof EVERYWHERE }}
 */
export function supportOf({ languages, git = true }) {
  const present = new Set(languages.map((l) => l.name));
  const rows = languages.map(({ name, share }) => {
    const own = packOf(name);
    const host = own ?? PACKS.find((p) => p.companions?.includes(name) && p.languages.some((l) => present.has(l)));
    const pack = host ? { id: host.id, name: host.name, verified: host.verified, tools: host.tools } : null;
    let level = 'best';
    if (GUI_ONLY.has(name)) {
      level = 'unsupported';
    } else if (pack?.verified) {
      level = 'supported';
    }
    return { name, share, counted: share >= LEAST_SHARE, level, pack };
  });
  const counted = rows.filter((r) => r.counted);
  const notRunning = rows
    .filter((r) => r.level !== 'supported')
    .map((r) => ({
      language: r.name,
      why: r.pack
        ? `The ${r.pack.name} pack is not verified yet: its checks run as best effort.`
        : `Delamain has no standards pack for ${r.name} yet.`,
    }));
  const gui = counted.filter((r) => r.level === 'unsupported');
  const short = counted.filter((r) => r.level === 'best');
  let level = 'supported';
  let reason = LEVELS.supported.words;
  if (!git) {
    level = 'unsupported';
    reason = 'This folder is no git repo: Delamain reads a repo through git.';
  } else if (gui.length > 0) {
    level = 'unsupported';
    reason = `${listed(gui.map((r) => r.name))} builds only inside its own GUI tool.`;
  } else if (counted.length === 0) {
    level = 'best';
    reason = 'The repo has no code Delamain knows: the checks of every repo run.';
  } else if (short.length > 0) {
    level = 'best';
    reason = `${listed(short.map((r) => `${r.name} (${percent(r.share)})`))} has no verified standards pack yet.`;
  }
  return { level, label: LEVELS[level].label, reason, languages: rows, notRunning, everywhere: EVERYWHERE };
}
