import path from 'node:path';

const LOCKS = new Set([
  'bun.lock',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'Cargo.lock',
  'go.mod',
  'Pipfile.lock',
  'poetry.lock',
  'pdm.lock',
  'pylock.toml',
  'uv.lock',
  'Gemfile.lock',
  'gems.locked',
  'composer.lock',
  'conan.lock',
  'pubspec.lock',
  'mix.lock',
  'cabal.project.freeze',
  'stack.yaml.lock',
  'gradle.lockfile',
  'buildscript-gradle.lockfile',
  'pom.xml',
  'packages.config',
  'packages.lock.json',
  'renv.lock',
]);
const LOOSE = /^requirements[\w.-]*\.txt$/u;
const KEPT_OUT = /(?:^|\/)node_modules\//u;
const ID = /^[\w.:-]{3,60}$/u;
const SAID_MAX = 200;
const NO_DATABASE = /no offline version of the OSV database/iu;
const LEVELS = [
  [9, 'critical'],
  [7, 'high'],
  [4, 'medium'],
  [0.1, 'low'],
];

export const PACKAGES_MAX = 200;
export const DATABASE_LINE =
  'osv-scanner scan source --recursive --offline-vulnerabilities --download-offline-databases .';

export const isLoose = (file) => LOOSE.test(path.posix.basename(file)) || path.posix.basename(file) === 'pom.xml';
const isLock = (file) => LOCKS.has(path.posix.basename(file)) || LOOSE.test(path.posix.basename(file));
export const lockFilesIn = (files) => files.filter((file) => isLock(file) && !KEPT_OUT.test(file));

export const packagesCall = (files, { offline }) => [
  'scan',
  'source',
  '--format',
  'json',
  '--verbosity',
  'error',
  '--no-resolve',
  '--no-call-analysis=all',
  ...(offline ? ['--offline'] : []),
  ...files.flatMap((file) => ['-L', `:${file}`]),
];

const listOf = (value) => (Array.isArray(value) ? value : []);
const oneLine = (text) =>
  String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .slice(0, SAID_MAX);

function compared(a, b) {
  const [left, right] = [a, b].map((one) => (String(one).match(/\d+/gu) ?? []).map(Number));
  for (let at = 0; at < Math.max(left.length, right.length); at += 1) {
    const gap = (left[at] ?? 0) - (right[at] ?? 0);
    if (gap !== 0) {
      return gap;
    }
  }
  return 0;
}

function fixIn(range, version) {
  let from = null;
  for (const event of listOf(range.events)) {
    from = event.introduced ?? from;
    if (event.fixed && compared(version, event.fixed) < 0 && (from === null || compared(version, from) >= 0)) {
      return event.fixed;
    }
  }
  return null;
}

function fixOf(hole, { name, version, ecosystem }) {
  return (
    listOf(hole.affected)
      .filter((one) => one.package?.name === name && one.package.ecosystem === ecosystem)
      .flatMap((one) => listOf(one.ranges))
      .filter((range) => range.type !== 'GIT')
      .map((range) => fixIn(range, version))
      .find(Boolean) ?? null
  );
}

const levelOf = (score) => LEVELS.find(([least]) => Number(score) >= least)?.[1] ?? 'unknown';

function holeOf(group, own, known) {
  const ids = listOf(group.ids).filter((id) => ID.test(id));
  const holes = ids.map((id) => known.get(id)).filter(Boolean);
  return {
    id: ids[0] ?? 'unknown',
    cve: listOf(group.aliases).find((id) => /^CVE-\d+-\d+$/u.test(id)) ?? null,
    severity: levelOf(group.max_severity),
    summary: oneLine(['summary', 'details'].flatMap((key) => holes.map((one) => one[key])).find(Boolean)),
    fixed: holes.map((one) => fixOf(one, own)).find(Boolean) ?? null,
  };
}

const RANKS = ['critical', 'high', 'medium', 'low', 'unknown'];
const rankOf = ({ severity }) => RANKS.indexOf(severity);

function packageOf(one, file) {
  const { name, version, ecosystem } = one.package;
  const known = new Map(listOf(one.vulnerabilities).map((hole) => [hole.id, hole]));
  const holes = listOf(one.groups)
    .map((group) => holeOf(group, one.package, known))
    .toSorted((a, b) => rankOf(a) - rankOf(b));
  const fixes = holes.map((hole) => hole.fixed);
  return {
    name,
    version,
    ecosystem,
    file,
    dev: listOf(one.dependency_groups).length > 0 && one.dependency_groups.every((group) => /dev|test/iu.test(group)),
    fixed: fixes.every(Boolean) ? fixes.toSorted(compared).at(-1) : null,
    holes,
  };
}

const givenName = (full, files) =>
  files
    .filter((file) => full === file || full.endsWith(`/${file}`))
    .toSorted((a, b) => b.length - a.length)
    .at(0) ?? path.posix.basename(full);

function resultsIn(out) {
  try {
    const { results } = JSON.parse(out);
    return Array.isArray(results) ? results : null;
  } catch {
    return null;
  }
}

function whyStopped({ code, timedOut, err }) {
  if (timedOut) {
    return { problem: 'It took too long and was stopped.' };
  }
  if (code === 0 || code === 1) {
    return { problem: 'Its answer could not be read.' };
  }
  if (NO_DATABASE.test(err)) {
    return {
      problem: 'In private mode nothing is sent out, and this PC has no offline database for these packages.',
      install: DATABASE_LINE,
    };
  }
  if (code === 128) {
    return { problem: 'It found no package in the lock files.' };
  }
  const said = oneLine(err);
  return { problem: `It stopped with error ${code}${said ? `: ${said}` : '.'}` };
}

export function readPackages(run, files) {
  const results = resultsIn(run.out);
  const packages = (results ?? [])
    .flatMap(({ source, packages: list }) =>
      listOf(list)
        .filter((one) => one.package?.name && listOf(one.groups).length > 0)
        .map((one) => packageOf(one, givenName(String(source?.path ?? '').replaceAll('\\', '/'), files))),
    )
    .toSorted((a, b) => rankOf(a.holes[0]) - rankOf(b.holes[0]) || a.name.localeCompare(b.name));
  const whole = results !== null && run.code === (packages.length > 0 ? 1 : 0);
  return {
    problem: null,
    install: null,
    ...(whole && !run.timedOut ? {} : whyStopped(run)),
    packages: packages.slice(0, PACKAGES_MAX),
    more: Math.max(0, packages.length - PACKAGES_MAX),
  };
}
