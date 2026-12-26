import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import path from 'node:path';
import { setInterval as every } from 'node:timers/promises';

const WORK = process.env.DELAMAIN_WORK ?? '/work';
const LEASE_MS = Number(process.env.DELAMAIN_LEASE_MS ?? 45e3);
const MISE = JSON.parse(process.env.DELAMAIN_MISE ?? '["mise"]');
const PACKAGES = '/opt/worker/packages.sh';
const CONFIGS = ['mise.toml', '.mise.toml', '.config/mise.toml', '.tool-versions'];
const OLD = 'This container is older than this Delamain. Get the setup file again and run it on that computer.';
const SETUP_MS = 30 * 60e3;
const KEEP_REFS = 40;
const DAY_MS = 864e5;
const [, , verb, repo, id, arg] = process.argv;
for (const name of [repo, id].filter(Boolean)) {
  if (!/^[\w-]+$/u.test(name)) {
    throw new Error('bad name');
  }
}

const runs = path.join(WORK, 'runs');
const dir = path.join(runs, String(id));
const at = (name) => path.join(dir, name);
const store = path.join(WORK, 'repos', `${repo}.git`);
const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};
const HIDDEN = { windowsHide: true };
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...HIDDEN }).trim();
const listed = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
const remove = (target) => fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

function alive(pid) {
  try {
    process.kill(pid, 0);
    return pid > 0;
  } catch {
    return false;
  }
}

function end(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, 'SIGKILL');
      return;
    } catch {}
  }
}

function sweep(name) {
  const mark = `DELAMAIN_RUN=${name}`;
  for (const pid of listed('/proc').filter((f) => /^\d+$/u.test(f) && Number(f) !== process.pid)) {
    if (readText(`/proc/${pid}/environ`).split('\0').includes(mark)) {
      end(Number(pid));
    }
  }
}

function limits() {
  const [quota, period] = readText('/sys/fs/cgroup/cpu.max').split(' ').map(Number);
  const memory = Number(readText('/sys/fs/cgroup/memory.max')) || totalmem();
  return {
    cpus: quota > 0 && period > 0 ? Math.max(1, Math.floor(quota / period)) : availableParallelism(),
    memoryGb: Math.round(memory / 2 ** 30),
    arch: process.arch,
    node: process.version,
  };
}

function ready(sha) {
  if (!fs.existsSync(store)) {
    fs.mkdirSync(path.dirname(store), { recursive: true });
    git('init', '-q', '--bare', store);
    git('--git-dir', store, 'config', 'gc.auto', '0');
  }
  git('--git-dir', store, 'config', 'receive.shallowUpdate', 'true');
  const found = spawnSync('git', ['--git-dir', store, 'cat-file', '-e', `${sha}^{commit}`], {
    stdio: 'ignore',
    ...HIDDEN,
  });
  return found.status === 0 ? 'yes' : 'no';
}

function tidy() {
  const refs = git('--git-dir', store, 'for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/runs');
  for (const ref of refs.split('\n').filter(Boolean).slice(KEEP_REFS)) {
    git('--git-dir', store, 'update-ref', '-d', ref);
  }
  for (const [folder, age] of [
    [runs, DAY_MS],
    [path.join(WORK, 'deps'), 14 * DAY_MS],
  ]) {
    for (const name of listed(folder)) {
      const target = path.join(folder, name);
      if (Date.now() - fs.statSync(target).mtimeMs > age) {
        remove(target);
      }
    }
  }
}

function checkout(tree, sha) {
  git('init', '-q', tree);
  git('-C', tree, 'remote', 'add', 'origin', store);
  const own = path.join(tree, '.git');
  fs.mkdirSync(path.join(own, 'objects', 'info'), { recursive: true });
  fs.writeFileSync(
    path.join(own, 'objects', 'info', 'alternates'),
    `${path.join(store, 'objects').replaceAll('\\', '/')}\n`,
  );
  if (fs.existsSync(path.join(store, 'shallow'))) {
    fs.copyFileSync(path.join(store, 'shallow'), path.join(own, 'shallow'));
  }
  git('-C', tree, 'checkout', '-q', '--detach', sha);
}

class SetupError extends Error {}

const cached = (name) => path.join(WORK, 'cache', name);
const tooled = (name) => path.join(WORK, 'tools', name);

function envOf(job) {
  const base = process.platform === 'win32' ? process.env : { PATH: process.env.PATH, LANG: 'C.UTF-8', USER: 'worker' };
  return {
    ...job.env,
    ...base,
    HOME: at('home'),
    TMPDIR: at('tmp'),
    SWARM_TEST_JOBS: String(job.jobs),
    DELAMAIN_RUN: id,
    MISE_DATA_DIR: tooled('mise'),
    MISE_CACHE_DIR: cached('mise'),
    MISE_TRUSTED_CONFIG_PATHS: runs,
    MISE_YES: '1',
    CARGO_HOME: tooled('cargo'),
    RUSTUP_HOME: tooled('rustup'),
    GOMODCACHE: cached('go-mod'),
    GOCACHE: cached('go-build'),
    PIP_CACHE_DIR: cached('pip'),
    UV_CACHE_DIR: cached('uv'),
    POETRY_CACHE_DIR: cached('poetry'),
    MAVEN_ARGS: `-Dmaven.repo.local=${cached('maven')}`,
    GRADLE_USER_HOME: cached('gradle'),
    NUGET_PACKAGES: cached('nuget'),
    npm_config_cache: cached('npm'),
    COREPACK_HOME: cached('corepack'),
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    PLAYWRIGHT_BROWSERS_PATH: cached('playwright'),
  };
}

function act([command, ...args], { why, ...options }) {
  try {
    return execFileSync(command, args, { ...HIDDEN, timeout: SETUP_MS, ...options });
  } catch (error) {
    throw new SetupError(error.code === 'ENOENT' ? OLD : why, { cause: error });
  }
}

function equip(tree, { tools = [], packages = [] }, { env, log }) {
  const shown = { cwd: tree, env, stdio: ['ignore', log, log] };
  if (packages.length > 0) {
    if (!fs.existsSync(PACKAGES)) {
      throw new SetupError(OLD);
    }
    act(['sudo', '-n', PACKAGES, ...packages], {
      ...shown,
      why: `It could not install the packages ${packages.join(', ')}.`,
    });
  }
  const config = CONFIGS.find((name) => fs.existsSync(path.join(tree, name)));
  if (tools.length === 0 && !config) {
    return env;
  }
  for (const tool of tools) {
    act([...MISE, 'install', '--quiet', tool], {
      ...shown,
      why: `It could not install ${tool}, which this repo needs.`,
    });
  }
  if (config) {
    act([...MISE, 'install', '--quiet'], { ...shown, why: `It could not install the tools that ${config} names.` });
  }
  const read = {
    ...shown,
    stdio: ['ignore', 'pipe', log],
    encoding: 'utf8',
    why: 'It could not read the tools of this repo.',
  };
  const full = { ...env, ...JSON.parse(act([...MISE, 'env', '--json', ...tools], read)) };
  if (!full.PATH.split(path.delimiter).some((folder) => /[\\/]python[\\/]/u.test(folder))) {
    return full;
  }
  const venv = at('venv');
  const python = { ...shown, env: full, shell: true, why: 'It could not make a Python environment.' };
  act([`python -m venv "${venv}"`], python);
  const bin = path.join(venv, process.platform === 'win32' ? 'Scripts' : 'bin');
  return { ...full, VIRTUAL_ENV: venv, PATH: `${bin}${path.delimiter}${full.PATH}` };
}

function install(tree, { install: cmd, share, tools = [] }, { env, log }) {
  if (!cmd) {
    return;
  }
  const shell = { ...HIDDEN, timeout: SETUP_MS, env, shell: true, stdio: ['ignore', log, log] };
  const keys = env.VIRTUAL_ENV ? [] : (share?.keys ?? []).filter((key) => fs.existsSync(path.join(tree, key)));
  if (keys.length === 0) {
    execFileSync(cmd, { cwd: tree, ...shell });
    return;
  }
  const hash = createHash('sha1').update([cmd, ...tools].join('\n'));
  for (const key of keys) {
    hash.update(key).update(fs.readFileSync(path.join(tree, key)));
  }
  const kept = path.join(WORK, 'deps', `${repo}-${hash.digest('hex').slice(0, 12)}`);
  if (fs.existsSync(kept)) {
    fs.utimesSync(kept, new Date(), new Date());
  } else {
    execFileSync(cmd, { cwd: tree, ...shell });
    const fresh = `${kept}.${process.pid}`;
    for (const name of share.dirs.filter((d) => fs.existsSync(path.join(tree, d)))) {
      fs.mkdirSync(path.dirname(path.join(fresh, name)), { recursive: true });
      fs.renameSync(path.join(tree, name), path.join(fresh, name));
    }
    try {
      fs.renameSync(fresh, kept);
    } catch {
      remove(fresh);
    }
  }
  for (const name of share.dirs.filter((d) => fs.existsSync(path.join(kept, d)))) {
    remove(path.join(tree, name));
    fs.mkdirSync(path.dirname(path.join(tree, name)), { recursive: true });
    fs.symlinkSync(path.join(kept, name), path.join(tree, name), 'junction');
  }
}

function finish(result) {
  fs.writeFileSync(at('result.tmp'), JSON.stringify(result));
  fs.renameSync(at('result.tmp'), at('result.json'));
}

async function run() {
  const job = JSON.parse(readText(at('job.json')));
  const log = fs.openSync(at('log'), 'a');
  const began = performance.now();
  const tree = at('tree');
  const kept = path.join(WORK, 'times', `${repo}.json`);
  const times = path.join(tree, '.claude', 'swarm', 'test-times.json');
  let env;
  try {
    checkout(tree, job.sha);
    fs.mkdirSync(at('home'));
    fs.mkdirSync(at('tmp'));
    env = equip(tree, job, { env: envOf(job), log });
    install(tree, job, { env, log });
    if (fs.existsSync(kept)) {
      fs.mkdirSync(path.dirname(times), { recursive: true });
      fs.copyFileSync(kept, times);
    }
  } catch (error) {
    fs.writeSync(log, `${error.message}\n${error.stderr ?? ''}\n`);
    finish({
      kind: 'machine',
      code: null,
      why: error instanceof SetupError ? error.message : 'The code could not be set up on it.',
    });
    return;
  }
  const readyMs = Math.round(performance.now() - began);
  const child = spawn(job.cmd, {
    shell: true,
    cwd: path.join(tree, job.folder ?? ''),
    env,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', log, log],
  });
  fs.writeFileSync(at('child'), String(child.pid));
  let cut = null;
  const watch = setInterval(() => {
    const left = Date.now() - fs.statSync(at('lease')).mtimeMs > LEASE_MS;
    if (left || performance.now() - began - readyMs > job.limitMs) {
      cut = left ? 'left' : 'timeout';
      end(child.pid);
      sweep(id);
    }
  }, 500);
  const [code, signal] = await new Promise((resolve) => {
    child.on('close', (...result) => resolve(result));
  });
  clearInterval(watch);
  const testMs = Math.round(performance.now() - began - readyMs);
  end(child.pid);
  sweep(id);
  if (fs.existsSync(times)) {
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.copyFileSync(times, `${kept}.${id}`);
    fs.renameSync(`${kept}.${id}`, kept);
  }
  finish({ kind: cut ?? 'test', code: cut ? 124 : (code ?? 1), signal, readyMs, testMs });
  for (const name of ['tree', 'tmp', 'home', 'venv']) {
    remove(at(name));
  }
  tidy();
}

function stopRun(name) {
  const folder = path.join(runs, name);
  if (fs.existsSync(path.join(folder, 'result.json'))) {
    return;
  }
  for (const file of ['pid', 'child']) {
    const pid = Number(readText(path.join(folder, file)));
    if (alive(pid)) {
      end(pid);
    }
  }
  sweep(name);
}

function start() {
  fs.mkdirSync(dir, { recursive: true });
  const text = fs.readFileSync(0, 'utf8');
  const seat = path.join(WORK, 'seats', JSON.parse(text).seat.replaceAll(/[^\w-]/gu, '-'));
  const before = readText(seat);
  if (before) {
    stopRun(before);
  }
  fs.mkdirSync(path.dirname(seat), { recursive: true });
  fs.writeFileSync(seat, id);
  fs.writeFileSync(at('job.json'), text);
  fs.writeFileSync(at('lease'), '');
  const child = spawn(process.execPath, [process.argv[1], 'run', repo, id], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  fs.writeFileSync(at('pid'), String(child.pid));
  child.unref();
}

async function follow() {
  let offset = Number(arg ?? 0);
  const caller = process.ppid;
  const buffer = Buffer.alloc(65536);
  const flush = () => {
    if (!fs.existsSync(at('log'))) {
      return;
    }
    const fd = fs.openSync(at('log'), 'r');
    for (let n = fs.readSync(fd, buffer, 0, buffer.length, offset); n > 0;) {
      fs.writeSync(1, buffer, 0, n);
      offset += n;
      n = fs.readSync(fd, buffer, 0, buffer.length, offset);
    }
    fs.closeSync(fd);
  };
  for await (const _ of every(250)) {
    if (process.ppid !== caller) {
      return;
    }
    fs.utimesSync(at('lease'), new Date(), new Date());
    const over = fs.existsSync(at('result.json')) || !alive(Number(readText(at('pid'))));
    flush();
    if (over) {
      const lost = JSON.stringify({ kind: 'machine', code: null, why: 'It restarted during the run.' });
      fs.writeSync(1, `\n#worker-result ${readText(at('result.json')) || lost}\n`);
      return;
    }
  }
}

const VERBS = {
  limits: () => console.log(JSON.stringify(limits())),
  ready: () => console.log(ready(id)),
  start,
  run,
  follow,
  stop: () => stopRun(id),
  clean: () => remove(dir),
};
await VERBS[verb]();
