// The targets of a passport: each kind of repo gives its rows from its own files, with how each value is known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetsOf } from './webui-passport-targets.mjs';

/** The targets of a repo with the files `texts` (path to text) and the manifest of its `package.json`, if any. */
function targets(texts) {
  const manifest = texts['package.json'] ? JSON.parse(texts['package.json']) : null;
  return targetsOf({ files: Object.keys(texts), manifest, read: (file) => texts[file] ?? null });
}

const row = (found, id) => found.rows.find((r) => r.id === id)?.values ?? [];
const values = (found, id) => row(found, id).map((v) => v.value);

test('a Node command-line tool: the systems its CI tests, the runtime it declares, what it ships as', () => {
  const found = targets({
    'package.json': JSON.stringify({ name: 'tool', bin: { tool: './cli.mjs' }, engines: { node: '>=22' } }),
    '.github/workflows/ci.yml': 'matrix:\n  os: [ubuntu-latest, windows-latest, macos-latest]\n',
    'cli.mjs': '',
  });

  assert.equal(found.kind, 'Command-line tool');
  assert.deepEqual(values(found, 'devices'), ['Terminal on a PC']);
  assert.deepEqual(row(found, 'os'), [
    { value: 'Linux', proof: 'ci', source: '.github/workflows/ci.yml' },
    { value: 'Windows', proof: 'ci', source: '.github/workflows/ci.yml' },
    { value: 'macOS', proof: 'ci', source: '.github/workflows/ci.yml' },
  ]);
  assert.deepEqual(row(found, 'runtime'), [{ value: 'Node.js >=22', proof: 'declared', source: 'package.json' }]);
  assert.deepEqual(row(found, 'cpu'), [
    { value: 'Any CPU the runtime supports', proof: 'inferred', source: 'package.json' },
  ]);
  assert.deepEqual(values(found, 'ships'), ['Command tool', 'npm package']);
});

test('a kernel: its architectures come from the arch folders, and it is its own operating system', () => {
  const found = targets({
    Kconfig: '',
    Makefile: '',
    'arch/x86/Kconfig': '',
    'arch/arm64/Kconfig': '',
    'arch/riscv/Kconfig': '',
    'kernel/fork.c': '',
  });

  assert.equal(found.kind, 'Operating system kernel');
  assert.deepEqual(values(found, 'cpu'), ['x86', 'arm64', 'riscv']);
  assert.deepEqual(row(found, 'cpu')[0], { value: 'x86', proof: 'declared', source: 'arch/x86' });
  assert.deepEqual(values(found, 'os'), ['None: it is the operating system']);
  assert.deepEqual(values(found, 'devices'), ['The machine itself (kernel)']);
  assert.deepEqual(values(found, 'runtime'), ['Native (no runtime)']);
});

test('one arch folder and no Kconfig is no kernel', () => {
  const found = targets({ 'arch/x86/notes.md': '', 'arch/readme.md': '' });

  assert.equal(found.kind, 'Codebase');
  assert.deepEqual(found.rows, []);
});

test('a mobile app: Android and iOS from their project files', () => {
  const found = targets({
    'android/app/src/main/AndroidManifest.xml': '',
    'ios/App.xcodeproj/project.pbxproj': '',
    'pubspec.yaml': 'name: app\nflutter:\n  uses-material-design: true\n',
  });

  assert.equal(found.kind, 'Mobile app');
  assert.deepEqual(values(found, 'devices'), ['Android phone or tablet', 'iPhone or iPad']);
  assert.deepEqual(values(found, 'os'), ['Android', 'iOS']);
  assert.deepEqual(values(found, 'runtime'), ['Flutter']);
});

test('a web app, a desktop app and a service are told by their packages and files', () => {
  const web = targets({ 'package.json': JSON.stringify({ private: true, dependencies: { react: '19' } }) });
  const desktop = targets({ 'package.json': JSON.stringify({ private: true, devDependencies: { electron: '33' } }) });
  const service = targets({ Dockerfile: '', 'go.mod': 'module x\n\ngo 1.23\n', 'internal/api.go': '' });

  assert.equal(web.kind, 'Web app');
  assert.deepEqual(row(web, 'devices'), [{ value: 'Browser', proof: 'inferred', source: 'package.json' }]);
  assert.deepEqual(values(web, 'ships'), []);
  assert.equal(desktop.kind, 'Desktop app');
  assert.equal(service.kind, 'Service');
  assert.deepEqual(values(service, 'runtime'), ['Go 1.23']);
  assert.deepEqual(values(service, 'ships'), ['Go module', 'Container image']);
});

test('Rust and Python: the version each manifest asks for, and the CPUs a workflow names', () => {
  const rust = targets({
    'Cargo.toml': '[package]\nname = "x"\nrust-version = "1.80"\n',
    'src/main.rs': '',
    '.github/workflows/release.yml':
      'target: [x86_64-unknown-linux-gnu, aarch64-apple-darwin]\nruns-on: ubuntu-24.04\n',
  });
  const python = targets({ 'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.11"\n' });

  assert.equal(rust.kind, 'Command-line tool');
  assert.deepEqual(values(rust, 'runtime'), ['Rust 1.80']);
  assert.deepEqual(values(rust, 'cpu'), ['x86-64', 'ARM64']);
  assert.deepEqual(values(rust, 'os'), ['Linux']);
  assert.equal(python.kind, 'Library');
  assert.deepEqual(values(python, 'runtime'), ['Python >=3.11']);
  assert.deepEqual(values(python, 'ships'), ['Python package']);
});

test('a row shows at most eight values, then a count of the rest', () => {
  const names = Array.from({ length: 12 }, (_, i) => `a${i}`);
  const files = Object.fromEntries(names.map((name) => [`arch/${name}/Kconfig`, '']));
  const found = targets({ Kconfig: '', ...files });

  assert.equal(values(found, 'cpu').length, 9);
  assert.equal(values(found, 'cpu').at(-1), '4 more');
});

test('the systems and CPUs a package.json limits itself to are declared', () => {
  const found = targets({ 'package.json': JSON.stringify({ name: 'n', os: ['darwin', 'linux'], cpu: ['arm64'] }) });

  assert.deepEqual(row(found, 'os'), [
    { value: 'macOS', proof: 'declared', source: 'package.json' },
    { value: 'Linux', proof: 'declared', source: 'package.json' },
  ]);
  assert.deepEqual(values(found, 'cpu'), ['ARM64']);
});
