import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const FRAMEWORKS = [
  { dep: 'next', name: 'Next.js', bin: 'next', args: (port) => ['dev', '-p', port, '-H', '127.0.0.1'] },
  { dep: 'nuxt', name: 'Nuxt', bin: 'nuxi', args: (port) => ['dev', '--port', port, '--host', '127.0.0.1'] },
  { dep: 'astro', name: 'Astro', bin: 'astro', args: (port) => ['dev', '--port', port, '--host', '127.0.0.1'] },
  {
    dep: '@sveltejs/kit',
    name: 'SvelteKit',
    bin: 'vite',
    args: (port) => ['dev', '--port', port, '--strictPort', '--host', '127.0.0.1'],
  },
  { dep: '@angular/cli', name: 'Angular', bin: 'ng', args: (port) => ['serve', '--port', port, '--host', '127.0.0.1'] },
  {
    dep: 'react-scripts',
    name: 'Create React App',
    bin: 'react-scripts',
    args: () => ['start'],
    env: (port) => ({ PORT: port, HOST: '127.0.0.1', BROWSER: 'none' }),
  },
  { dep: 'vite', name: 'Vite', bin: 'vite', args: (port) => ['--port', port, '--strictPort', '--host', '127.0.0.1'] },
  {
    dep: 'webpack-dev-server',
    name: 'webpack',
    bin: 'webpack',
    args: (port) => ['serve', '--port', port, '--host', '127.0.0.1'],
  },
  { dep: 'parcel', name: 'Parcel', bin: 'parcel', args: (port, entry) => [entry, '--port', port] },
];

const PLACES = ['apps', 'packages'];
const FOLDERS = ['web', 'frontend', 'client', 'site', 'app', 'ui', 'www'];
const SKIP = new Set(['node_modules', 'dist', 'build', '.git', '.claude', '.venv', 'venv', '__pycache__']);
const FAVOURED = /web|app|client|front|site|ui/u;

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

const dirsOf = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.'))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
};

function workspacesOf(root) {
  const { workspaces } = readJson(path.join(root, 'package.json')) ?? {};
  const listed = Array.isArray(workspaces) ? workspaces : (workspaces?.packages ?? []);
  const block = /^packages:[^\n]*\n((?:[ \t]*(?:-|#)[^\n]*\n?|[ \t]*\n)*)/mu.exec(
    readText(path.join(root, 'pnpm-workspace.yaml')).replaceAll('\r', ''),
  );
  const pnpm = [...(block?.[1] ?? '').matchAll(/^[ \t]*-[ \t]*['"]?([^'"\s#]+)/gmu)].map((match) => match[1]);
  return [...listed, ...pnpm]
    .filter((one) => typeof one === 'string' && !one.startsWith('!'))
    .map((one) => one.replace(/^\.\//u, '').replace(/\/$/u, ''))
    .flatMap((one) => {
      const place = /^([^*]+)\/\*{1,2}$/u.exec(one)?.[1];
      if (place) {
        return dirsOf(path.join(root, place)).map((name) => `${place}/${name}`);
      }
      return one.includes('*') || one.startsWith('..') || !existsSync(path.join(root, one)) ? [] : [one];
    });
}

export function foldersOf(root) {
  return [
    ...new Set([
      '.',
      ...PLACES.flatMap((place) => dirsOf(path.join(root, place)).map((name) => `${place}/${name}`)),
      ...FOLDERS.filter((name) => existsSync(path.join(root, name))),
      ...workspacesOf(root),
    ]),
  ];
}

export function binOf(root, dir, bin) {
  const names = process.platform === 'win32' ? [`${bin}.cmd`, bin] : [bin];
  let at = path.resolve(root, dir);
  for (;;) {
    for (const name of names) {
      const file = path.join(at, 'node_modules', '.bin', name);
      if (existsSync(file)) {
        return file;
      }
    }
    if (path.relative(path.resolve(root), at) === '' || path.dirname(at) === at) {
      return null;
    }
    at = path.dirname(at);
  }
}

function entryOf(root, dir, pkg) {
  if (typeof pkg.source === 'string') {
    return pkg.source;
  }
  return ['index.html', 'src/index.html'].find((file) => existsSync(path.join(root, dir, file))) ?? 'index.html';
}

function nodeApp(root, dir) {
  const pkg = readJson(path.join(root, dir, 'package.json'));
  if (!pkg) {
    return null;
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const framework = FRAMEWORKS.find((one) => Object.hasOwn(deps, one.dep));
  if (!framework) {
    return null;
  }
  const bin = binOf(root, dir, framework.bin);
  const entry = entryOf(root, dir, pkg);
  return {
    dir,
    kind: 'node',
    framework: framework.name,
    name: pkg.name ?? path.basename(path.resolve(root, dir)),
    pageless: framework.name === 'Vite' && !existsSync(path.join(root, dir, 'index.html')),
    command: (port) => ({
      file: bin,
      args: framework.args(String(port), entry),
      env: framework.env?.(String(port)) ?? {},
    }),
    missing: bin ? null : `The ${framework.name} app in ${dir} has no node_modules, so it cannot start.`,
  };
}

function pythonOf(root, dir) {
  const inside = ['.venv/Scripts/python.exe', '.venv/bin/python', 'venv/Scripts/python.exe', 'venv/bin/python']
    .flatMap((file) => [path.join(root, dir, file), path.join(root, file)])
    .find((file) => existsSync(file));
  return inside ?? (process.platform === 'win32' ? 'python' : 'python3');
}

function pyFiles(root, dir) {
  try {
    return readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.py'));
  } catch {
    return [];
  }
}

function pythonApp(root, dir) {
  const files = pyFiles(root, dir);
  if (files.length === 0) {
    return null;
  }
  const python = pythonOf(root, dir);
  const base = { dir, kind: 'python', name: path.basename(path.resolve(root, dir)), missing: null };
  if (files.includes('manage.py')) {
    return {
      ...base,
      framework: 'Django',
      command: (port) => ({
        file: python,
        args: ['manage.py', 'runserver', `127.0.0.1:${port}`, '--noreload'],
        env: {},
      }),
    };
  }
  const texts = files.map((file) => [file, readText(path.join(root, dir, file))]);
  const flask = texts.find(([, text]) => /\bFlask\(\s*__name__/u.test(text));
  if (flask) {
    const module = flask[0].replace(/\.py$/u, '');
    return {
      ...base,
      framework: 'Flask',
      command: (port) => ({ file: python, args: ['-m', 'flask', '--app', module, 'run', '--port', port], env: {} }),
    };
  }
  const fast = texts.find(([, text]) => /\bFastAPI\(/u.test(text));
  if (fast) {
    const module = fast[0].replace(/\.py$/u, '');
    const name = /^(\w+)\s*=\s*FastAPI\(/mu.exec(fast[1])?.[1] ?? 'app';
    return {
      ...base,
      framework: 'FastAPI',
      command: (port) => ({
        file: python,
        args: ['-m', 'uvicorn', `${module}:${name}`, '--host', '127.0.0.1', '--port', port],
        env: {},
      }),
    };
  }
  const plain = texts.find(
    ([, text]) => /HTTPServer\(/u.test(text) && /\(\s*['"][^'"]*['"]\s*,\s*\d+\s*\)/u.test(text),
  );
  if (plain) {
    const port = Number(/\(\s*['"][^'"]*['"]\s*,\s*(\d+)\s*\)/u.exec(plain[1])[1]);
    return {
      ...base,
      framework: 'Python http.server',
      fixedPort: port,
      command: () => ({ file: python, args: [plain[0]], env: {} }),
    };
  }
  return null;
}

function staticApp(root, dir) {
  const found = ['.', 'public', 'docs', 'site'].find((sub) => existsSync(path.join(root, dir, sub, 'index.html')));
  if (found === undefined) {
    return null;
  }
  const at = path.posix.join(dir, found);
  return {
    dir: at,
    kind: 'static',
    framework: 'Static pages',
    name: path.basename(path.resolve(root, at)),
    missing: null,
  };
}

const rank = (app) => {
  const kind = { node: 0, python: 1, static: 2 }[app.kind];
  const favoured = FAVOURED.test(app.dir) ? 0 : 1;
  return kind * 10 + (app.pageless ? 5 : 0) + favoured + (app.dir === '.' ? 0 : 0.5);
};

export function appsOf(root) {
  const apps = [];
  for (const dir of foldersOf(root)) {
    const app = nodeApp(root, dir) ?? pythonApp(root, dir);
    if (app) {
      apps.push(app);
    }
  }
  if (apps.length === 0) {
    for (const dir of foldersOf(root)) {
      const app = staticApp(root, dir);
      if (app) {
        apps.push(app);
      }
    }
  }
  return apps.toSorted((a, b) => rank(a) - rank(b));
}
