import { copyFile, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sh } from '../runner/run-files/proc.mjs';
import { onPath } from '../providers/find-bin.mjs';

export const SECONDS = 15;
const PREFIX = 'delamain-attack-';
const FILES_MAX = 60_000;
const BYTES_MAX = 1024 ** 3;
const TEXT_MAX = 2 * 1024 * 1024;
const TOLD_MAX = 6000;
const INPUT_MAX = 2000;
const AT_ONCE = 48;
const BUILD_MS = 5 * 60e3;
const MODULES = path.join(import.meta.dirname, 'node-modules.mjs');
const TEST = 'TestDelamainAttack';
const PASSED_ON =
  /^(?:systemroot|windir|systemdrive|comspec|pathext|nodefaultcurrentdirectoryinexepath|programfiles.*|programdata|commonprogram.*|number_of_processors|processor_architecture|lang|lc_all)$/iu;

export class AttackError extends Error {}

async function inGroups(list, size, each) {
  const groups = Array.from({ length: Math.ceil(list.length / size) }, (_, at) =>
    list.slice(at * size, (at + 1) * size),
  );
  await groups.reduce(async (before, group) => {
    await before;
    await Promise.all(group.map((one) => each(one)));
  }, Promise.resolve());
}

export async function filesOf(root) {
  const { code, out, err } = await sh('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root });
  if (code !== 0) {
    throw new AttackError(`The files of the project could not be listed: ${err.trim().split('\n').at(-1)}`);
  }
  const files = [...new Set(out.split('\0').filter(Boolean))];
  if (files.length > FILES_MAX) {
    throw new AttackError(`The project has ${files.length} files. A copy is made of at most ${FILES_MAX}.`);
  }
  return files;
}

async function linksOf(root) {
  const { out } = await sh('git', ['ls-files', '-s', '-z'], { cwd: root });
  return out
    .split('\0')
    .filter((line) => line.startsWith('120000 '))
    .map((line) => line.slice(line.indexOf('\t') + 1));
}

async function copyOf(root, files, to) {
  let bytes = 0;
  await inGroups(files, AT_ONCE, async (file) => {
    const from = path.join(root, file);
    const found = await lstat(from).catch(() => null);
    if (!found?.isFile()) {
      return;
    }
    bytes += found.size;
    if (bytes > BYTES_MAX) {
      throw new AttackError('The project is larger than 1 GB, which is too much to copy.');
    }
    await mkdir(path.dirname(path.join(to, file)), { recursive: true });
    await copyFile(from, path.join(to, file));
  });
}

const real = (file) => {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
};

export function moduleFolders(root, files, links = []) {
  const packages = files.filter((file) => path.posix.basename(file) === 'package.json');
  const own = packages.map((file) => path.join(root, path.dirname(file)));
  const up = [];
  for (let dir = path.resolve(root); !up.includes(dir); dir = path.dirname(dir)) {
    up.push(dir);
  }
  const brought = new Set(links.map((file) => path.resolve(root, file).toLowerCase()));
  const found = [...own, ...up]
    .map((dir) => path.join(dir, 'node_modules'))
    .filter((dir) => existsSync(dir) && !brought.has(path.resolve(dir).toLowerCase()));
  return [...new Set(found.flatMap((dir) => [dir, real(dir)]).filter(Boolean))];
}

const under = (folder) => path.join(folder, '*');

function nodeCall({ box, root, files, links, file, programs }) {
  const [major] = process.versions.node.split('.').map(Number);
  const reads = [box.code, box.tmp, box.home, ...moduleFolders(root, files, links)].map(under);
  return {
    env: { ATTACK_ROOT: root, ATTACK_COPY: box.code, ...(programs ? { PATH: process.env.PATH } : { PATH: '' }) },
    steps: [
      [
        process.execPath,
        [
          process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission',
          ...[...reads, MODULES].map((one) => `--allow-fs-read=${one}`),
          ...[box.tmp, box.home].map((one) => `--allow-fs-write=${under(one)}`),
          ...(major >= 25 ? ['--allow-net'] : []),
          ...(programs ? ['--allow-child-process'] : []),
          ...(nodeModule.registerHooks ? ['--import', pathToFileURL(MODULES).href] : []),
          path.join(box.code, file),
        ],
      ],
    ],
  };
}

const programOf = (names, what) => {
  const found = names.flatMap((name) => onPath(name)).find((file) => !/[\\/]WindowsApps[\\/]/iu.test(file));
  if (!found) {
    throw new AttackError(`${what} is not installed: ${names.join(' or ')} was not found.`);
  }
  return found;
};

function ownPython(root) {
  const inside = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'];
  return ['.venv', 'venv'].map((dir) => path.join(root, dir, ...inside)).find((file) => existsSync(file));
}

function pythonCall({ box, root, file }) {
  const python = ownPython(root) ?? programOf(['python', 'python3'], 'Python');
  return {
    env: {
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONUTF8: '1',
      PYTHONPATH: [box.code, path.join(box.code, 'src')].join(path.delimiter),
    },
    steps: [[python, [path.join(box.code, file)]]],
  };
}

function goCall({ box, file }) {
  const go = programOf(['go'], 'Go');
  const cwd = path.join(box.code, path.dirname(file));
  const program = path.join(box.tmp, 'attack.test.exe');
  const { GOMODCACHE, GOPATH } = process.env;
  return {
    env: {
      GOMODCACHE: GOMODCACHE ?? path.join(GOPATH ?? path.join(homedir(), 'go'), 'pkg', 'mod'),
      GOCACHE: path.join(box.tmp, 'go'),
      GOPROXY: 'off',
      GOTOOLCHAIN: 'local',
    },
    build: [[go, ['test', '-c', '-o', program, '.'], cwd]],
    steps: [[program, ['-test.run', `^${TEST}$`, '-test.v', '-test.timeout', '0'], cwd]],
  };
}

function rustCall({ box, home }) {
  const cargo = programOf(['cargo'], 'Rust');
  const cwd = path.join(box.code, home);
  const test = ['test', '--offline', '--test', 'delamain_attack'];
  return {
    env: {
      CARGO_HOME: process.env.CARGO_HOME ?? path.join(homedir(), '.cargo'),
      RUSTUP_HOME: process.env.RUSTUP_HOME ?? path.join(homedir(), '.rustup'),
      CARGO_TARGET_DIR: path.join(box.tmp, 'target'),
      CARGO_TERM_COLOR: 'never',
    },
    build: [[cargo, [...test, '--no-run'], cwd]],
    steps: [[cargo, [...test, '--quiet', '--', '--nocapture'], cwd]],
  };
}

const compiled =
  (names, what, standard) =>
  ({ box, file }) => {
    const program = path.join(box.tmp, 'attack.exe');
    const folders = ['.', 'include', 'src'].map((dir) => `-I${path.join(box.code, dir)}`);
    const args = [standard, '-O1', ...folders, path.join(box.code, file), '-o', program];
    return {
      env: {},
      build: [[programOf(names, what), process.platform === 'win32' ? args : [...args, '-lm', '-lpthread']]],
      steps: [[program, []]],
    };
  };

const CALLS = {
  node: nodeCall,
  python: pythonCall,
  go: goCall,
  rust: rustCall,
  c: compiled(['cc', 'gcc', 'clang'], 'A C compiler', '-std=c17'),
  cpp: compiled(['c++', 'g++', 'clang++'], 'A C++ compiler', '-std=c++20'),
};

export const callOf = (language, given) => CALLS[language](given);

export function envOf(box, seconds, extra, given = process.env) {
  const kept = Object.entries(given).filter(([name]) => PASSED_ON.test(name));
  return {
    ...Object.fromEntries(kept),
    PATH: given.PATH ?? given.Path ?? '',
    TEMP: box.tmp,
    TMP: box.tmp,
    TMPDIR: box.tmp,
    HOME: box.home,
    USERPROFILE: box.home,
    APPDATA: box.home,
    LOCALAPPDATA: box.home,
    XDG_CONFIG_HOME: box.home,
    XDG_CACHE_HOME: box.home,
    ATTACK_SECONDS: String(seconds),
    ...extra,
  };
}

const RUNNER = /^(?:.* --- FAILED|failures:|test result:|--- FAIL:|FAIL$|[ \t]+delamain_attack_test\.go:\d+:)[\s\S]*/mu;

const firstIn = (text) =>
  text
    .replace(RUNNER, '')
    .replaceAll(/^[ \t]*seed\b.*$/gimu, '')
    .trim()
    .slice(0, INPUT_MAX);

export function readRun({ code, out, err, timedOut = false, flooded = false }) {
  const said = `${out}\n${err}`;
  const told = said.trim().slice(0, TOLD_MAX);
  if (flooded) {
    return { state: 'error', told: `It printed more than ${TEXT_MAX} characters.\n${told}` };
  }
  if (timedOut) {
    return { state: 'error', told: `It did not stop at its time limit.\n${told}` };
  }
  const broken = /^[ \t]*BROKEN\b[ \t:]*(?<input>[\s\S]*)/mu.exec(out);
  if (broken) {
    return { state: 'broken', input: firstIn(broken.groups.input) || firstIn(err), told };
  }
  const tries = Number(/^.*\bHOLDS (?<tries>[\d,]+)\s*$/mu.exec(out)?.groups.tries.replaceAll(',', '') ?? 0);
  if (code === 0 && tries > 0) {
    return { state: 'held', tries, told };
  }
  const lacks = /permission: 'ChildProcess'/u.test(said);
  return { state: 'error', told: told || 'It printed nothing.', ...(lacks ? { needs: 'programs' } : {}) };
}

async function stepRun([program, args, cwd], { box, env, timeoutMs }) {
  const stop = new AbortController();
  let size = 0;
  const answer = await sh(program, args, {
    cwd: cwd ?? box.code,
    env,
    timeoutMs,
    signal: stop.signal,
    onOut: (piece) => {
      size += piece.length;
      if (size > TEXT_MAX) {
        stop.abort();
      }
    },
  });
  return { ...answer, flooded: answer.stopped };
}

async function clear(folder, base) {
  const rel = path.relative(base, folder);
  if (path.dirname(folder) !== base || !rel.startsWith(PREFIX) || !(await lstat(folder)).isDirectory()) {
    return;
  }
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

async function boxIn(folder) {
  const box = { code: path.join(folder, 'code'), tmp: path.join(folder, 'tmp'), home: path.join(folder, 'home') };
  await Promise.all(Object.values(box).map((dir) => mkdir(dir)));
  return box;
}

const lastSaid = ({ out, err }) => `${out}\n${err}`.trim().slice(0, TOLD_MAX);

async function buildAll(steps, given) {
  return steps.reduce(async (before, step) => {
    const failed = await before;
    if (failed) {
      return failed;
    }
    const answer = await stepRun(step, { ...given, timeoutMs: BUILD_MS });
    return answer.code === 0 ? null : { state: 'error', told: `It could not be built.\n${lastSaid(answer)}` };
  }, Promise.resolve(null));
}

export async function runAttack({
  root,
  language,
  attack,
  guard,
  home = '.',
  changes = {},
  programs = false,
  seconds = SECONDS,
  base = tmpdir(),
}) {
  const place = await realpath(base);
  const files = await filesOf(root);
  const folder = await mkdtemp(path.join(place, PREFIX));
  try {
    const box = await boxIn(folder);
    await copyOf(root, files, box.code);
    const file = language.place({ guard, home });
    const put = { ...changes, [file]: attack };
    await Promise.all(
      Object.entries(put).map(async ([name, text]) => {
        await mkdir(path.dirname(path.join(box.code, name)), { recursive: true });
        await writeFile(path.join(box.code, name), text);
      }),
    );
    const links = await linksOf(root);
    const own = { box, root: real(root) ?? path.resolve(root), files, links, file, home, programs };
    const call = callOf(language.id, own);
    const env = envOf(box, seconds, call.env);
    const failed = await buildAll(call.build ?? [], { box, env });
    if (failed) {
      return failed;
    }
    const start = performance.now();
    const seen = readRun(await stepRun(call.steps[0], { box, env, timeoutMs: (seconds * 3 + 40) * 1000 }));
    return { ...seen, seconds: Math.max(1, Math.round((performance.now() - start) / 1000)) };
  } finally {
    await clear(folder, place);
  }
}
