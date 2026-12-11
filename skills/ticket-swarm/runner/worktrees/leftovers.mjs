// The processes an agent run leaves behind. A tree walk misses a process whose parent already ended (a Git Bash
// `tail -f | grep` on Windows), so each run marks its environment, which every process below it inherits.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** The environment variable that holds the id of an agent run. */
export const RUN_ENV = 'SWARM_RUN_ID';

/** Prints the Windows pid of each Git Bash process whose environment has the line `$1`. */
const SCAN = `for f in $(/usr/bin/grep -lazx "$1" /proc/[0-9]*/environ 2>/dev/null); do /usr/bin/cat "\${f%environ}winpid"; done`;

let gitBash;

/** The `bash.exe` of Git for Windows, or null. Not the `bash` on PATH: that one can be WSL. */
function findGitBash() {
  if (gitBash === undefined) {
    const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true });
    // `<root>/mingw64/libexec/git-core`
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

/** From `/proc`; none where the system has no `/proc`. */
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
        return false; // It ended, or it is not ours.
      }
    })
    .map(Number);
}

/** Kill every process that still carries the mark of run `id`. Returns how many it ended. */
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
    } catch {
      // It ended by itself.
    }
  }
  return ended;
}
