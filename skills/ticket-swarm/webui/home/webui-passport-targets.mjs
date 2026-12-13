// Where a repo runs, for its passport: the devices, the operating systems, the CPU architectures, the runtime and
// what it ships as. No rule names a repo: each reads a file that many repos have. A value says how it is known:
// `ci` (a CI workflow tests it), `declared` (a file of the repo says it) or `inferred` (a file suggests it).

/**
 * @typedef {{ value: string, proof: 'ci' | 'declared' | 'inferred', source: string }} TargetValue
 * @typedef {{ id: 'devices' | 'os' | 'cpu' | 'runtime' | 'ships', label: string, values: TargetValue[] }} TargetRow
 */

/** The most values a row shows; the rest are one count. */
const ROW_MAX = 8;
const CI_FILE =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|azure-pipelines\.yml|\.circleci\/config\.yml)$/u;
/** The most CI files the passport reads. */
const CI_MAX = 20;
const CI_OS = [
  [/\bubuntu-[\w.]+/iu, 'Linux'],
  [/\bwindows-[\w.]+/iu, 'Windows'],
  [/\bmacos-[\w.]+/iu, 'macOS'],
];
const CPUS = [
  [/\b(?:x86_64|amd64|x64)\b/iu, 'x86-64'],
  [/\b(?:aarch64|arm64)\b/iu, 'ARM64'],
  [/\b(?:armv7\w*|armhf)\b/iu, 'ARMv7'],
  [/\b(?:i686|i386|ia32)\b/iu, 'x86'],
  [/\briscv64\w*\b/iu, 'RISC-V 64'],
  [/\bppc64le\b/iu, 'POWER'],
  [/\bs390x\b/iu, 's390x'],
  [/\bwasm32\b/iu, 'WebAssembly'],
];
const NODE_OS = { linux: 'Linux', win32: 'Windows', darwin: 'macOS', android: 'Android', freebsd: 'FreeBSD' };
const NODE_CPU = {
  x64: 'x86-64',
  arm64: 'ARM64',
  arm: 'ARMv7',
  ia32: 'x86',
  riscv64: 'RISC-V 64',
  wasm32: 'WebAssembly',
};
/** The packages that make a repo a page in a browser. */
const WEB = ['react', 'vue', 'svelte', 'next', 'nuxt', '@angular/core', 'solid-js', 'astro', 'vite', 'preact'];
const DESKTOP = ['electron', '@tauri-apps/api', '@tauri-apps/cli', 'nw'];
const PHONE = ['react-native', 'expo', '@capacitor/core', '@ionic/core'];
const ANY = 'Any CPU the runtime supports';

const base = (file) => file.slice(file.lastIndexOf('/') + 1);
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);
const isTop = (file) => !file.includes('/');

/** The values of `row` with no double, at most `ROW_MAX`: the rest are a count. */
function capped(values) {
  const seen = new Set();
  const own = values.filter((v) => !seen.has(v.value) && seen.add(v.value));
  if (own.length <= ROW_MAX) {
    return own;
  }
  const { proof, source } = own[ROW_MAX];
  return [...own.slice(0, ROW_MAX), { value: `${own.length - ROW_MAX} more`, proof, source }];
}

/** What the files and the manifests of the repo say it is, as flags with the file that says so. */
function signsOf({ files, manifest, read }) {
  const top = new Set(files.filter(isTop));
  const first = (test) => files.find(test) ?? null;
  const deps = { ...manifest?.dependencies, ...manifest?.devDependencies, ...manifest?.peerDependencies };
  const has = (names) => names.some((name) => Object.hasOwn(deps, name));
  const text = (file) => (top.has(file) ? (read(file) ?? '') : '');
  const cargo = text('Cargo.toml');
  const pyproject = text('pyproject.toml');
  const pubspec = text('pubspec.yaml');
  const arches = [...new Set(files.filter((f) => /^arch\/[^/]+\//u.test(f)).map((f) => f.split('/')[1]))];
  return {
    top,
    manifest,
    cargo,
    pyproject,
    pubspec,
    goMod: text('go.mod'),
    arches,
    kernel: arches.length > 1 && top.has('Kconfig'),
    android: first((f) => base(f) === 'AndroidManifest.xml'),
    ios: first((f) => /\.xcodeproj\//u.test(f) || base(f) === 'Podfile'),
    flutter: /^\s*flutter:/mu.test(pubspec) ? 'pubspec.yaml' : null,
    phonePackage: manifest && has(PHONE) ? 'package.json' : null,
    desktop: (manifest && has(DESKTOP) ? 'package.json' : null) ?? first((f) => f.startsWith('src-tauri/')),
    web: (manifest && has(WEB) ? 'package.json' : null) ?? (top.has('index.html') ? 'index.html' : null),
    board: (top.has('platformio.ini') ? 'platformio.ini' : null) ?? first((f) => f.endsWith('.ino')),
    container: first((f) => isTop(f) && /^(?:Dockerfile|Containerfile|docker-compose\.ya?ml|compose\.ya?ml)$/u.test(f)),
    nodeBin: manifest?.bin ? 'package.json' : null,
    rustBin: /^\[\[bin\]\]/mu.test(cargo) || files.includes('src/main.rs') ? 'Cargo.toml' : null,
    goMain: top.has('go.mod') ? first((f) => f === 'main.go' || /^cmd\/[^/]+\/main\.go$/u.test(f)) : null,
    pyScript: /^\[project\.scripts\]/mu.test(pyproject) ? 'pyproject.toml' : null,
    native: first((f) => isTop(f) && /^(?:CMakeLists\.txt|Makefile|meson\.build|configure\.ac)$/u.test(f)),
    jvm: first((f) => isTop(f) && /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/u.test(f)),
  };
}

/** The CI files of the repo with their text. */
function ciOf({ files, read }) {
  return files
    .filter((f) => CI_FILE.test(f))
    .slice(0, CI_MAX)
    .map((file) => ({ file, text: read(file) ?? '' }));
}

/** One value per pattern of `table` that a CI file holds, with that file as its source. */
const fromCi = (ci, table) =>
  table.flatMap(([pattern, value]) => {
    const hit = ci.find(({ text }) => pattern.test(text));
    return hit ? [{ value, proof: 'ci', source: hit.file }] : [];
  });

const declared = (value, source) => ({ value, proof: 'declared', source });
const inferred = (value, source) => ({ value, proof: 'inferred', source });

/** The runtime the repo needs, from the manifest of each language it has one for. */
function runtimeOf(s) {
  const found = [];
  const node = s.manifest?.engines?.node;
  if (typeof node === 'string' && node) {
    found.push(declared(`Node.js ${node}`, 'package.json'));
  } else if (s.manifest) {
    found.push(inferred('Node.js', 'package.json'));
  }
  const python = /^\s*requires-python\s*=\s*["'](?<range>[^"']+)["']/mu.exec(s.pyproject)?.groups.range;
  if (python) {
    found.push(declared(`Python ${python}`, 'pyproject.toml'));
  } else if (s.pyproject || s.top.has('requirements.txt') || s.top.has('setup.py')) {
    found.push(inferred('Python', s.pyproject ? 'pyproject.toml' : 'requirements.txt'));
  }
  const go = /^go\s+(?<version>[\d.]+)/mu.exec(s.goMod)?.groups.version;
  if (go) {
    found.push(declared(`Go ${go}`, 'go.mod'));
  }
  if (s.cargo) {
    const rust = /^\s*rust-version\s*=\s*["'](?<version>[^"']+)["']/mu.exec(s.cargo)?.groups.version;
    found.push(rust ? declared(`Rust ${rust}`, 'Cargo.toml') : inferred('Rust (compiled)', 'Cargo.toml'));
  }
  if (s.pubspec) {
    found.push(declared(s.flutter ? 'Flutter' : 'Dart', 'pubspec.yaml'));
  }
  if (s.jvm) {
    found.push(inferred('JVM', s.jvm));
  }
  if (found.length === 0 && s.native) {
    found.push(inferred('Native (no runtime)', s.native));
  }
  return found;
}

/** The devices the repo is used on. */
function devicesOf(s) {
  const cli = s.nodeBin ?? s.rustBin ?? s.goMain ?? s.pyScript;
  return [
    s.kernel && declared('The machine itself (kernel)', 'Kconfig'),
    s.android && declared('Android phone or tablet', s.android),
    s.ios && inferred('iPhone or iPad', s.ios),
    !s.android && !s.ios && (s.flutter ?? s.phonePackage) && declared('Phone', s.flutter ?? s.phonePackage),
    s.desktop && declared('Desktop app', s.desktop),
    s.web && inferred('Browser', s.web),
    cli && declared('Terminal on a PC', cli),
    s.container && inferred('Server or container', s.container),
    s.board && declared('Microcontroller', s.board),
  ].filter(Boolean);
}

/** The operating systems: those a CI workflow tests, then those a file declares. */
function osOf(s, ci) {
  return [
    ...fromCi(ci, CI_OS),
    ...strings(s.manifest?.os)
      .filter((name) => Object.hasOwn(NODE_OS, name))
      .map((name) => declared(NODE_OS[name], 'package.json')),
    s.android && declared('Android', s.android),
    s.ios && inferred('iOS', s.ios),
    s.kernel && declared('None: it is the operating system', 'Kconfig'),
  ].filter(Boolean);
}

/** The CPU architectures: those a file declares, then those a CI workflow names. */
function cpuOf(s, ci) {
  return [
    ...(s.kernel ? s.arches.map((name) => declared(name, `arch/${name}`)) : []),
    ...strings(s.manifest?.cpu)
      .filter((name) => Object.hasOwn(NODE_CPU, name))
      .map((name) => declared(NODE_CPU[name], 'package.json')),
    ...fromCi(ci, CPUS),
  ];
}

/** What the repo ships as. */
function shipsOf(s) {
  const { manifest } = s;
  const bins = typeof manifest?.bin === 'string' ? [manifest.name] : Object.keys(manifest?.bin ?? {});
  return [
    s.kernel && declared('Kernel image', 'Kconfig'),
    ...bins.filter(Boolean).map((name) => declared(`Command ${name}`, 'package.json')),
    manifest?.name && manifest.private !== true && declared('npm package', 'package.json'),
    s.cargo && declared(s.rustBin ? 'Rust binary' : 'Rust crate', 'Cargo.toml'),
    /^\[project\]/mu.test(s.pyproject) && declared('Python package', 'pyproject.toml'),
    s.goMod && declared(s.goMain ? 'Go binary' : 'Go module', 'go.mod'),
    s.android && declared('Android app', s.android),
    s.ios && inferred('iOS app', s.ios),
    s.container && inferred('Container image', s.container),
  ].filter(Boolean);
}

/** The kind of the repo, in two or three words. */
function kindOf(s, ships) {
  const kinds = [
    [s.kernel, 'Operating system kernel'],
    [s.android || s.ios || s.flutter || s.phonePackage, 'Mobile app'],
    [s.desktop, 'Desktop app'],
    [s.board, 'Firmware'],
    [s.web, 'Web app'],
    [s.nodeBin || s.rustBin || s.goMain || s.pyScript, 'Command-line tool'],
    [s.container, 'Service'],
    [ships.length > 0, 'Library'],
  ];
  return kinds.find(([yes]) => yes)?.[1] ?? 'Codebase';
}

/**
 * The kind of a repo and the rows of its targets. `files` are the paths of the repo with `/` between the parts,
 * `manifest` its `package.json` (null with none), and `read` gives the text of a file, or null.
 * @param {{ files: string[], manifest: object | null, read: (file: string) => string | null }} repo
 * @returns {{ kind: string, rows: TargetRow[] }}
 */
export function targetsOf(repo) {
  const s = signsOf(repo);
  const ci = ciOf(repo);
  const runtime = runtimeOf(s);
  const [from] = runtime;
  // A repo that names no system runs where its runtime does: said as a guess, with the file that names the runtime.
  const open = (values) => (values.length === 0 && from && !s.native ? [inferred(ANY, from.source)] : values);
  const ships = shipsOf(s);
  const rows = [
    { id: 'devices', label: 'Used on', values: devicesOf(s) },
    { id: 'os', label: 'Operating system', values: open(osOf(s, ci)) },
    { id: 'cpu', label: 'CPU', values: open(cpuOf(s, ci)) },
    { id: 'runtime', label: 'Runtime', values: runtime },
    { id: 'ships', label: 'Ships as', values: ships },
  ];
  return {
    kind: kindOf(s, ships),
    rows: rows
      .filter((row) => row.values.length > 0)
      .map(({ id, label, values }) => ({ id, label, values: capped(values) })),
  };
}
