import { gitAt } from './snapshot.mjs';

const DEEPEST = 3;
const MOST_PROJECTS = 30;
const ASIDE = /(?:^|\/)(?:tests?|testdata|fixtures?|examples?|samples?|vendor|third_party|node_modules)\//iu;
const NAME = /^[\w:./@-]+$/u;
const VERSION = /^[\w.+*-]+$/u;
const NEWEST_PYTHON = 13;
const CONFIGS = ['mise.toml', '.mise.toml', '.config/mise.toml', '.tool-versions'];
const ALIASES = { go: 'go(?:lang)?', node: 'node(?:js)?', dotnet: 'dotnet(?:-core)?' };

const firstLine = (text) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#')) ?? '';
const pick = (pattern) => (text) => pattern.exec(text)?.groups.v ?? null;
const plain = (text) => firstLine(text).replace(/^v(?=\d)/u, '');
const numbered = (text) => pick(/(?<v>\d[\w.]*)/u)(firstLine(text));
const javaOf = (version) => version?.replaceAll('_', '.').replace(/^1\.(?=\d)/u, '') ?? null;

function nodeOf(text) {
  const wanted = plain(text).toLowerCase();
  return wanted === 'lts/*' ? 'lts' : wanted.replace('lts/', 'lts-');
}

function pythonOf(text) {
  const asked =
    pick(/(?:requires-python|python_requires|python_version|^python)\s*=\s*["'](?<v>[^"']+)["']/mu)(text) ?? '';
  const minor = (pattern) => Number(pattern.exec(asked)?.groups.n ?? Number.NaN);
  const exact = /^\s*(?:==\s*)?(?<v>3\.\d+)(?:\.[\d*]+)?\s*$/u.exec(asked)?.groups.v;
  if (exact) {
    return exact;
  }
  const least = minor(/(?:>=|~=|\^|~|>)\s*3\.(?<n>\d+)/u) || 0;
  const below = minor(/<\s*3\.(?<n>\d+)/u) || Infinity;
  const most = minor(/<=\s*3\.(?<n>\d+)/u) || Infinity;
  return `3.${Math.min(Math.max(NEWEST_PYTHON, least), below - 1, most)}`;
}

const TARGETS = /<TargetFrameworks?\b[^>]*>(?<v>[^<]*)</gu;

function netOf(text) {
  const targets = [...text.matchAll(TARGETS)].map((m) => m.groups.v).join(';');
  return [...targets.matchAll(/\bnet(?<v>\d+)\.\d/gu)].map((m) => Number(m.groups.v));
}

const POM = /<(?:maven\.compiler\.release|java\.version|maven\.compiler\.source|release)>(?<v>[\d.]+)</u;
const GRADLE = /(?:languageVersion[^\d\n]*|jvmToolchain\(\s*|(?:source|target)Compatibility[^\d\n]*)(?<v>\d[\d._]*)/u;

const LANGUAGES = [
  {
    tool: 'node',
    versions: [
      [/^\.node-version$/u, nodeOf],
      [/^\.nvmrc$/u, nodeOf],
    ],
  },
  {
    tool: 'go',
    versions: [
      [/^\.go-version$/u, numbered],
      [/^go\.mod$/u, (text) => pick(/^toolchain go(?<v>[\d.]+)/mu)(text) ?? pick(/^go (?<v>[\d.]+)/mu)(text)],
    ],
    signs: /^go\.mod$/u,
    usual: 'latest',
  },
  {
    tool: 'rust',
    versions: [
      [/^rust-toolchain\.toml$/u, pick(/channel\s*=\s*["'](?<v>[^"']+)["']/u)],
      [/^rust-toolchain$/u, (text) => pick(/channel\s*=\s*["'](?<v>[^"']+)["']/u)(text) ?? plain(text)],
    ],
    signs: /^Cargo\.toml$/u,
    usual: 'stable',
  },
  {
    tool: 'python',
    versions: [
      [/^\.python-version$/u, numbered],
      [/^pyproject\.toml$/u, pythonOf],
      [/^setup\.(?:cfg|py)$/u, pythonOf],
      [/^Pipfile$/u, pythonOf],
    ],
    signs: /^requirements[\w.-]*\.txt$/u,
    usual: `3.${NEWEST_PYTHON}`,
  },
  {
    tool: 'java',
    versions: [
      [/^\.java-version$/u, (text) => javaOf(numbered(text))],
      [/^pom\.xml$/u, (text) => javaOf(pick(POM)(text))],
      [/^build\.gradle(?:\.kts)?$/u, (text) => javaOf(pick(GRADLE)(text))],
    ],
    signs: /^(?:pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?)$/u,
    usual: '21',
  },
  {
    tool: 'dotnet',
    versions: [[/^global\.json$/u, pick(/"version"\s*:\s*"(?<v>[^"]+)"/u)]],
    each: [/(?:^Directory\.Build\.props|\.(?:cs|fs|vb)proj)$/u, netOf],
    signs: /\.(?:cs|fs|vb)proj$/u,
    usual: '10',
  },
  {
    tool: 'ruby',
    versions: [
      [/^\.ruby-version$/u, numbered],
      [/^Gemfile$/u, pick(/^ruby\s+["'][^\d"']*(?<v>[\d.]+)["']/mu)],
    ],
    signs: /^Gemfile$/u,
    usual: 'latest',
  },
  { tool: 'uv', signs: /^uv\.lock$/u, usual: 'latest' },
  { tool: 'poetry', signs: /^poetry\.lock$/u, usual: 'latest' },
  { tool: 'maven', signs: /^pom\.xml$/u, unless: /^mvnw$/u, usual: 'latest' },
  { tool: 'gradle', signs: /^build\.gradle(?:\.kts)?$/u, unless: /^gradlew$/u, usual: 'latest' },
  { tool: 'bun', signs: /^bun\.lockb?$/u, usual: 'latest' },
  { tool: 'deno', signs: /^deno\.(?:jsonc?|lock)$/u, usual: 'latest' },
];

const nameOf = (file) => file.slice(file.lastIndexOf('/') + 1);
const depth = (file) => file.split('/').length;

async function versionIn(rules, files, read) {
  for await (const [pattern, find] of rules) {
    const file = files.find((f) => pattern.test(nameOf(f)));
    const version = file ? find(await read(file)) : null;
    if (version && VERSION.test(version)) {
      return version;
    }
  }
  return null;
}

async function everyIn([pattern, find], files, read) {
  const texts = await Promise.all(
    files
      .filter((f) => pattern.test(nameOf(f)))
      .slice(0, MOST_PROJECTS)
      .map(read),
  );
  const majors = [...new Set(texts.flatMap(find))].toSorted((a, b) => b - a);
  return majors.length > 0 ? majors.map(String) : null;
}

export async function toolsIn(all, read) {
  const files = all
    .filter((file) => depth(file) <= DEEPEST && !ASIDE.test(file))
    .toSorted((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  const has = (pattern) => files.some((file) => pattern.test(nameOf(file)));
  const own = (await Promise.all(CONFIGS.filter((file) => all.includes(file)).map(read))).join('\n');
  const named = (tool) => new RegExp(String.raw`^\s*"?${ALIASES[tool] ?? tool}"?(?:\s|=)`, 'mu').test(own);
  const found = {};
  for await (const { tool, versions = [], each, signs, unless, usual } of LANGUAGES) {
    if (named(tool) || (unless && has(unless))) {
      continue;
    }
    const version =
      (await versionIn(versions, files, read)) ??
      (each && (await everyIn(each, files, read))) ??
      (signs && has(signs) ? usual : null);
    if (version) {
      found[tool] = version;
    }
  }
  return found;
}

export async function toolchain(cwd, sha, machine = {}) {
  const listed = await gitAt(cwd, ['ls-tree', '-r', '--name-only', '--full-tree', '-z', sha]);
  const read = async (file) => await gitAt(cwd, ['show', `${sha}:${file}`]);
  const tools = { ...(await toolsIn(listed.split('\0').filter(Boolean), read)), ...machine.tools };
  const packages = (machine.packages ?? []).filter((name) => /^[a-z\d][a-z\d+.-]*[a-z\d+]$/u.test(name));
  return {
    tools: Object.entries(tools)
      .flatMap(([name, versions]) => [versions].flat().map((version) => [name, version]))
      .filter(([name, version]) => version && NAME.test(name) && VERSION.test(String(version)))
      .map(([name, version]) => `${name}@${version}`),
    packages,
  };
}
