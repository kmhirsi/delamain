import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DEPTH = 2;
const FOLDERS_MAX = 80;
const FOUND_MAX = 24;
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'venv', '__pycache__', 'fixtures']);
const SCRIPT = /^(?<verb>dev|develop|start|serve|server|api|web|preview|storybook|docs|test)(?::[\w.-]+)*$/u;
const ORDER = [
  'dev',
  'develop',
  'start',
  'serve',
  'web',
  'server',
  'api',
  'compose',
  'storybook',
  'docs',
  'preview',
  'test',
];
const PAGES = ['next', 'nuxt', 'astro', 'vite', '@sveltejs/kit', '@angular/cli', 'react-scripts', 'parcel', 'gatsby'];
const NAMED = { api: 'API', test: 'Tests', docs: 'Docs', storybook: 'Storybook', server: 'Server', web: 'Web app' };
const MANAGERS = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
];
const COMPOSE = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];

const textOf = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const jsonOf = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const dirsIn = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name))
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    return [];
  }
};

function foldersOf(root) {
  const found = ['.'];
  let level = ['.'];
  for (let depth = 0; depth < DEPTH && found.length < FOLDERS_MAX; depth += 1) {
    level = level.flatMap((dir) => dirsIn(path.join(root, dir)).map((name) => (dir === '.' ? name : `${dir}/${name}`)));
    found.push(...level);
  }
  return found.slice(0, FOLDERS_MAX);
}

const capital = (word) => `${word[0].toUpperCase()}${word.slice(1)}`;

const plainName = (text) => capital(text.replaceAll(/[-_:.]+/gu, ' ').trim() || 'App');

export const digestOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

function managerOf(root, dir, pkg) {
  const named = /^(?<name>pnpm|yarn|bun|npm)@/u.exec(pkg.packageManager ?? '')?.groups.name;
  if (named) {
    return named;
  }
  const places = [path.join(root, dir), root];
  return MANAGERS.find(([lock]) => places.some((place) => existsSync(path.join(place, lock))))?.[1] ?? 'npm';
}

const commandOf = (manager, script) => {
  if (manager === 'npm') {
    return ['test', 'start'].includes(script) ? `npm ${script}` : `npm run ${script}`;
  }
  return manager === 'bun' ? `bun run ${script}` : `${manager} ${script}`;
};

function scriptName({ dir, script, verb, pages }) {
  const rest = script.slice(verb.length + 1);
  const place = dir === '.' ? '' : path.posix.basename(dir);
  if (rest) {
    return plainName(`${place ? `${place} ` : ''}${verb === 'dev' ? '' : `${verb} `}${rest}`);
  }
  if (NAMED[verb]) {
    return place && place !== verb ? `${plainName(place)} ${NAMED[verb]}` : NAMED[verb];
  }
  if (place) {
    return NAMED[place] ?? plainName(place);
  }
  return pages ? 'Web app' : 'App';
}

function scriptsIn(root, dir) {
  const file = path.posix.join(dir, 'package.json');
  const pkg = jsonOf(path.join(root, file));
  const scripts = pkg && typeof pkg.scripts === 'object' && pkg.scripts ? pkg.scripts : {};
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const pages = PAGES.some((name) => Object.hasOwn(deps, name)) || existsSync(path.join(root, dir, 'index.html'));
  return Object.keys(scripts)
    .filter((script) => typeof scripts[script] === 'string' && SCRIPT.test(script))
    .map((script) => {
      const { verb } = SCRIPT.exec(script).groups;
      const bodies = [`pre${script}`, script, `post${script}`].map((name) => scripts[name]).filter(Boolean);
      return {
        id: `found:${dir}:${script}`,
        verb,
        name: scriptName({ dir, script, verb, pages }),
        script,
        command: commandOf(managerOf(root, dir, pkg), script),
        folder: dir,
        source: file,
        runs: bodies.join('\n'),
        serves: verb !== 'test',
      };
    });
}

function othersIn(root, dir) {
  const at = (name) => path.join(root, dir, name);
  const one = (key, verb, name, command, source, body) => ({
    id: `found:${dir}:${key}`,
    verb,
    name: dir === '.' ? name : `${plainName(path.posix.basename(dir))} ${name}`,
    script: key,
    command,
    folder: dir,
    source: path.posix.join(dir, source),
    runs: '',
    body,
    serves: true,
  });
  const compose = COMPOSE.find((name) => existsSync(at(name)));
  const make = textOf(at('Makefile'));
  const target = make && /^(?<name>dev|run|serve|start):/mu.exec(make)?.groups.name;
  return [
    existsSync(at('manage.py')) &&
      one('manage.py', 'dev', 'Django', 'python manage.py runserver', 'manage.py', textOf(at('manage.py'))),
    existsSync(at('src/main.rs')) &&
      existsSync(at('Cargo.toml')) &&
      one('cargo', 'dev', 'Rust app', 'cargo run', 'Cargo.toml', textOf(at('Cargo.toml'))),
    existsSync(at('main.go')) &&
      existsSync(at('go.mod')) &&
      one('go', 'dev', 'Go app', 'go run .', 'go.mod', textOf(at('go.mod'))),
    target && one('make', 'dev', 'Make', `make ${target}`, 'Makefile', make),
    compose && one('compose', 'compose', 'Docker Compose', 'docker compose up', compose, textOf(at(compose))),
  ].filter(Boolean);
}

function namesOf(apps) {
  const count = new Map();
  for (const { name } of apps) {
    count.set(name, (count.get(name) ?? 0) + 1);
  }
  return (app) => (count.get(app.name) > 1 ? `${app.name} (${app.script})` : app.name);
}

export function foundApps(root) {
  const found = foldersOf(root)
    .flatMap((dir) => scriptsIn(root, dir).concat(othersIn(root, dir)))
    .toSorted((a, b) => ORDER.indexOf(a.verb) - ORDER.indexOf(b.verb))
    .slice(0, FOUND_MAX);
  const nameOf = namesOf(found);
  return found.map(({ id, name, script, command, folder, source, runs, body, serves }) => ({
    id,
    name: nameOf({ name, script }),
    command,
    folder,
    address: null,
    from: 'repo',
    source,
    runs,
    serves,
    digest: digestOf(command, folder, runs, body ?? null),
  }));
}
