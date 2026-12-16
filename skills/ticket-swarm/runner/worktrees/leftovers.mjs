import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const RUN_ENV = 'SWARM_RUN_ID';

const SCAN = `for f in $(/usr/bin/grep -lazx "$1" /proc/[0-9]*/environ 2>/dev/null); do /usr/bin/cat "\${f%environ}winpid"; done`;

let gitBash;

function findGitBash() {
  if (gitBash === undefined) {
    const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true });
    const bash = path.resolve(r.stdout?.trim() || '.', '..', '..', '..', 'usr', 'bin', 'bash.exe');
    gitBash = existsSync(bash) ? bash : null;
  }
  return gitBash;
}

function windowsPids(mark) {
  const bash = findGitBash();
  if (!bash) {
    return [];
  }
  const r = spawnSync(bash, ['--noprofile', '--norc', '-c', SCAN, 'scan', mark], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30e3,
  });
  return (r.stdout ?? '').split(/\s+/u).map(Number).filter(Boolean);
}

function procPids(mark) {
  if (!existsSync('/proc')) {
    return [];
  }
  return readdirSync('/proc')
    .filter((d) => /^\d+$/u.test(d))
    .filter((d) => {
      try {
        return readFileSync(`/proc/${d}/environ`, 'utf8').split('\0').includes(mark);
      } catch {
        return false;
      }
    })
    .map(Number);
}

export function killLeftovers(id) {
  const mark = `${RUN_ENV}=${id}`;
  const windows = process.platform === 'win32';
  const pids = windows ? windowsPids(mark) : procPids(mark);
  let ended = 0;
  for (const pid of pids) {
    if (windows) {
      ended += spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).status === 0 ? 1 : 0;
      continue;
    }
    try {
      process.kill(pid, 'SIGKILL');
      ended++;
    } catch {}
  }
  return ended;
}
