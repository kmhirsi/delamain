import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { setInterval as every } from 'node:timers/promises';

const WORK = process.env.DELAMAIN_WORK ?? '/work';
const LEASE_MS = Number(process.env.DELAMAIN_LEASE_MS ?? 45e3);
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

function space(folder) {
  const stat = fs.statfsSync(fs.existsSync(folder) ? folder : tmpdir());
  return { free: stat.bavail * stat.bsize, all: stat.blocks * stat.bsize };
}

function limits() {
  const [quota, period] = readText('/sys/fs/cgroup/cpu.max').split(' ').map(Number);
  const memory = Number(readText('/sys/fs/cgroup/memory.max')) || totalmem();
  return {
    cpus: quota > 0 && period > 0 ? Math.max(1, Math.floor(quota / period)) : availableParallelism(),
    memoryGb: Math.round(memory / 2 ** 30),
    sharedMb: Math.round(space('/dev/shm').all / 2 ** 20),
    diskGb: Math.round(space(WORK).free / 2 ** 30),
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

function install(tree, { install: cmd, share }, log) {
  if (!cmd) {
    return;
  }
  const shell = { ...HIDDEN, shell: true, stdio: ['ignore', log, log] };
  const keys = (share?.keys ?? []).filter((key) => fs.existsSync(path.join(tree, key)));
  if (keys.length === 0) {
    execFileSync(cmd, { cwd: tree, ...shell });
    return;
  }
  const hash = createHash('sha1').update(cmd);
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
  const began = Date.now();
  const tree = at('tree');
  const kept = path.join(WORK, 'times', `${repo}.json`);
  const times = path.join(tree, '.claude', 'swarm', 'test-times.json');
  try {
    git('clone', '-q', '--shared', '--no-checkout', store, tree);
    git('-C', tree, 'checkout', '-q', '--detach', job.sha);
    install(tree, job, log);
    fs.mkdirSync(at('home'));
    fs.mkdirSync(at('tmp'));
    if (fs.existsSync(kept)) {
      fs.mkdirSync(path.dirname(times), { recursive: true });
      fs.copyFileSync(kept, times);
    }
  } catch (error) {
    fs.writeSync(log, `${error.message}\n${error.stderr ?? ''}\n`);
    finish({ kind: 'machine', code: null, why: 'The code could not be set up on it.' });
    return;
  }
  const readyMs = Date.now() - began;
  const own = { HOME: at('home'), TMPDIR: at('tmp'), SWARM_TEST_JOBS: String(job.jobs), DELAMAIN_RUN: id };
  const base = process.platform === 'win32' ? process.env : { PATH: process.env.PATH, LANG: 'C.UTF-8', USER: 'worker' };
  const child = spawn(job.cmd, {
    shell: true,
    cwd: path.join(tree, job.folder ?? ''),
    env: { ...base, ...own },
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', log, log],
  });
  fs.writeFileSync(at('child'), String(child.pid));
  let cut = null;
  const watch = setInterval(() => {
    const left = Date.now() - fs.statSync(at('lease')).mtimeMs > LEASE_MS;
    if (left || Date.now() - began - readyMs > job.limitMs) {
      cut = left ? 'left' : 'timeout';
      end(child.pid);
      sweep(id);
    }
  }, 500);
  const [code, signal] = await new Promise((resolve) => {
    child.on('close', (...result) => resolve(result));
  });
  clearInterval(watch);
  const testMs = Date.now() - began - readyMs;
  end(child.pid);
  sweep(id);
  if (fs.existsSync(times)) {
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.copyFileSync(times, `${kept}.${id}`);
    fs.renameSync(`${kept}.${id}`, kept);
  }
  finish({ kind: cut ?? 'test', code: cut ? 124 : (code ?? 1), signal, readyMs, testMs });
  for (const name of ['tree', 'tmp', 'home']) {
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
