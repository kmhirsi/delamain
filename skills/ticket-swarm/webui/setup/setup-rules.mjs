import { exec } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { detectSwarmDefaults } from '../../../update-gh-board/init.mjs';
import { killTree } from '../../runner/interface-processes.mjs';
import { textAt } from './setup-state.mjs';

const TRY_MS = 10 * 60e3;
const TAIL = 600;
const LINE = 160;
const SCRIPTS = [
  { name: 'Lint', keys: ['lint', 'lint:check', 'check:lint', 'test:code', 'eslint'] },
  { name: 'Format', keys: ['format:check', 'check:format', 'prettier:check', 'fmt:check', 'test:other'] },
  { name: 'Types', keys: ['typecheck', 'type-check', 'check:types', 'types', 'tsc', 'test:typecheck'] },
  { name: 'Tests', keys: ['test:unit', 'test:app', 'test', 'tests'] },
];
const CI_ONLY = /no test specified/iu;

const rule = (name, command, from) => ({ name, command, from, on: true });

function packageRules(root) {
  let scripts;
  try {
    ({ scripts = {} } = JSON.parse(textAt(root, 'package.json') ?? '{}'));
  } catch {
    return [];
  }
  const { install = 'npm install' } = detectSwarmDefaults(root);
  const [manager] = install.split(' ');
  const run = manager === 'yarn' ? 'yarn' : `${manager} run`;
  return SCRIPTS.flatMap(({ name, keys }) => {
    const key = keys.find((one) => typeof scripts[one] === 'string' && !CI_ONLY.test(scripts[one]));
    return key ? [rule(name, `${run} ${key}`, 'package.json')] : [];
  });
}

function pythonRules(root) {
  const file = ['pyproject.toml', 'setup.cfg', 'tox.ini', 'requirements.txt'].find((one) => textAt(root, one) !== null);
  if (!file) {
    return [];
  }
  const text = ['pyproject.toml', 'setup.cfg', 'tox.ini', 'requirements-dev.txt', 'requirements.txt']
    .map((one) => textAt(root, one) ?? '')
    .join('\n');
  return [
    /\bruff\b/u.test(text) ? rule('Lint', 'ruff check .', file) : null,
    /\bblack\b/u.test(text) ? rule('Format', 'black --check .', file) : null,
    /\bmypy\b/u.test(text) ? rule('Types', 'mypy .', file) : null,
    /\bpytest\b/u.test(text) || existsSync(path.join(root, 'tests')) ? rule('Tests', 'python -m pytest', file) : null,
  ].filter(Boolean);
}

const NATIVE = {
  'Cargo.toml': [
    ['Lint', 'cargo clippy --all-targets -- -D warnings'],
    ['Format', 'cargo fmt --check'],
    ['Tests', 'cargo test'],
  ],
  'go.mod': [
    ['Lint', 'go vet ./...'],
    ['Tests', 'go test ./...'],
  ],
  'pom.xml': [['Tests', 'mvn -q verify']],
  'build.gradle': [['Tests', 'gradle check']],
  'build.gradle.kts': [['Tests', 'gradle check']],
  'mix.exs': [
    ['Format', 'mix format --check-formatted'],
    ['Tests', 'mix test'],
  ],
  Gemfile: [['Tests', 'bundle exec rake']],
  'pubspec.yaml': [
    ['Lint', 'dart analyze'],
    ['Tests', 'dart test'],
  ],
};

const nativeRules = (root) =>
  Object.entries(NATIVE).flatMap(([file, rows]) =>
    existsSync(path.join(root, file)) ? rows.map(([name, command]) => rule(name, command, file)) : [],
  );

function dotnetRules(root) {
  const file = readdirSync(root).find((name) => /\.(?:sln|slnx|csproj)$/u.test(name));
  return file ? [rule('Tests', 'dotnet test', file)] : [];
}

function makeRules(root) {
  const text = textAt(root, 'Makefile') ?? '';
  return [
    ['Lint', 'lint'],
    ['Tests', 'test'],
    ['Checks', 'check'],
  ].flatMap(([name, target]) =>
    new RegExp(`^${target}\\s*:`, 'mu').test(text) ? [rule(name, `make ${target}`, 'Makefile')] : [],
  );
}

export function rulesFound(root) {
  const found = [...packageRules(root), ...pythonRules(root), ...nativeRules(root), ...dotnetRules(root)];
  return found.length > 0 ? found : makeRules(root);
}

export function rulesGiven(given) {
  if (!Array.isArray(given) || given.length > 12) {
    return null;
  }
  const rules = given.map((one) => ({
    name:
      String(one?.name ?? '')
        .trim()
        .slice(0, 40) || 'Check',
    command: String(one?.command ?? '').trim(),
    from: one?.from ? String(one.from).slice(0, 80) : null,
    on: one?.on !== false,
    ...(one?.tried && typeof one.tried.ok === 'boolean' ? { tried: one.tried } : {}),
  }));
  return rules.every((one) => one.command !== '' && one.command.length <= 300 && !one.command.includes('\n'))
    ? rules
    : null;
}

export function tryRule(root, { command }, { signal, says = () => {}, timeout = TRY_MS, kill = killTree } = {}) {
  const from = Date.now();
  return new Promise((resolve) => {
    const ended = { late: false };
    const child = exec(
      command,
      { cwd: root, windowsHide: true, maxBuffer: 64 << 20, env: { ...process.env, CI: '1' } },
      (error, stdout, stderr) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', leave);
        if (ended.late) {
          resolve({ ok: false, ms: timeout, missing: false, tail: 'It did not end in time, so it was stopped.' });
          return;
        }
        const said = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
        resolve({
          ok: !error,
          ms: Date.now() - from,
          missing: error?.code === 127 || error?.code === 9009 || /is not recognized as|command not found/u.test(said),
          tail: error ? said.slice(-TAIL) || error.message : '',
        });
      },
    );
    for (const out of [child.stdout, child.stderr]) {
      out.on('data', (chunk) => {
        const line = stripVTControlCharacters(String(chunk))
          .trim()
          .split(/[\r\n]+/u)
          .at(-1);
        if (line) {
          says(line.trim().slice(0, LINE));
        }
      });
    }
    const timer = setTimeout(() => {
      ended.late = true;
      kill(child);
    }, timeout);
    const leave = () => {
      clearTimeout(timer);
      resolve(null);
      kill(child);
    };
    signal?.addEventListener('abort', leave, { once: true });
  });
}
