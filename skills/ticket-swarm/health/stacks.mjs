export const GATES = ['format', 'lint', 'types', 'tests', 'coverage', 'security'];

export const GATE_NAMES = {
  format: 'Format',
  lint: 'Lint',
  types: 'Types',
  tests: 'Tests',
  coverage: 'Coverage',
  security: 'Security',
};

export const LEAST_SHARE = 0.1;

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
    companions: ['HTML', 'CSS'],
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
    verified: true,
    checks: {
      format: 'golangci-lint fmt --diff',
      lint: 'golangci-lint run .',
      types: 'go build ./...',
      tests: 'go test -race .',
      coverage:
        'go test -run Covered -coverprofile=cover.out . && go-test-coverage --profile cover.out --threshold-total 90',
      security: 'govulncheck .',
    },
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
    verified: true,
    checks: {
      format: 'cargo fmt --all --check',
      lint: 'cargo clippy -p calc --all-targets -- -D warnings',
      types: 'cargo check --workspace --all-targets',
      tests: 'cargo nextest run -p calc',
      coverage:
        'cargo llvm-cov -p calc --fail-under-lines 90 -- covered || (echo line coverage is under 90 percent && exit 1)',
      security: 'cargo deny check advisories',
    },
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
    verified: true,
    checks: {
      format: 'clang-format --dry-run --Werror calc.cpp calc.h calc_test.cpp typed.cpp',
      lint: 'clang-tidy calc.cpp -- -std=c++17',
      types: 'cmake --preset default && cmake --build --preset default',
      tests: 'cmake --preset default && cmake --build --preset tests && ctest --preset default',
      coverage:
        'cmake --preset cov && cmake --build --preset cov && ctest --preset cov && gcovr --gcov-executable "llvm-cov gcov" --filter calc.cpp --fail-under-line 90 build-cov',
      security: 'cmake --preset asan && cmake --build --preset asan && ctest --preset asan',
    },
    tools: {
      format: 'clang-format',
      lint: 'clang-tidy',
      types: '-Wall -Werror',
      tests: 'GoogleTest with ctest',
      coverage: 'llvm-cov (gcovr)',
      security: 'ASan',
    },
  },
  {
    id: 'protobuf',
    name: 'Protocol Buffers',
    languages: ['Protocol Buffers'],
    verified: true,
    checks: {
      format: 'buf format --diff --exit-code',
      lint: 'buf lint',
      types: 'buf breaking --against baseline',
    },
    tools: { format: 'buf format', lint: 'buf lint', types: 'buf breaking' },
  },
];

export const EVERYWHERE = [
  { id: 'secrets', name: 'Secrets', tool: 'gitleaks' },
  { id: 'dependencies', name: 'Known vulnerabilities', tool: 'osv-scanner' },
  { id: 'suppressions', name: 'Suppressions', tool: 'comment patterns' },
  { id: 'coverage', name: 'Coverage', tool: 'an lcov or Cobertura report' },
  { id: 'ci', name: 'CI state', tool: 'the CI runs' },
  { id: 'docs', name: 'Docs and board', tool: 'the README, docs and the board' },
];

const GUI_ONLY = new Set(['LabVIEW', 'Simulink', 'Scratch']);

const BY_LANGUAGE = new Map(PACKS.flatMap((pack) => pack.languages.map((language) => [language, pack])));

export const packOf = (language) => BY_LANGUAGE.get(language) ?? null;

const percent = (share) => `${Math.max(1, Math.round(share * 100))}%`;

const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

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
