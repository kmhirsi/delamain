import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const LIST_MS = 15_000;
const GRACE_MS = 2500;
const STEP_MS = 100;
const WINDOWS_LIST =
  "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.Ticks, $_.Name }";

const rowsOf = (text) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/\s+/u))
    .filter(([pid, parent]) => /^\d+$/u.test(pid) && /^\d+$/u.test(parent ?? ''));

const LISTS = {
  win32: async () => {
    const encoded = Buffer.from(WINDOWS_LIST, 'utf16le').toString('base64');
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded];
    const { stdout } = await run('powershell.exe', args, { windowsHide: true, timeout: LIST_MS, maxBuffer: 1 << 24 });
    return rowsOf(stdout).map(([pid, parent, born, name]) => ({
      pid: Number(pid),
      parent: Number(parent),
      group: 0,
      born,
      asks: name === 'cmd.exe',
    }));
  },
  posix: async () => {
    const { stdout } = await run('ps', ['-A', '-o', 'pid=,ppid=,pgid=,lstart='], { timeout: LIST_MS });
    return rowsOf(stdout).map(([pid, parent, group, ...born]) => ({
      pid: Number(pid),
      parent: Number(parent),
      group: Number(group),
      born: born.join(' '),
    }));
  },
};

export const processes = LISTS[process.platform] ?? LISTS.posix;

const olderThan = (one, other) => /^\d+$/u.test(one.born) && BigInt(one.born) > BigInt(other.born);

export function treeOf(pid, list) {
  const top = list.find((one) => one.pid === pid);
  const found = top ? [top] : [];
  for (const parent of found) {
    found.push(...list.filter((one) => one.parent === parent.pid && !found.includes(one) && !olderThan(parent, one)));
  }
  const groups = new Set([pid, ...found.map(({ group }) => group)].filter((group) => group > 1));
  const own = list.find((one) => one.pid === process.pid)?.group;
  groups.delete(own);
  const beside = list.filter((one) => one.group > 0 && groups.has(one.group) && !found.includes(one));
  return [...found, ...beside].filter((one) => one.pid !== process.pid);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const kill = (pid) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
};

async function gone(isGone, ms) {
  for await (const wait of Array.from({ length: Math.ceil(ms / STEP_MS) }, () => STEP_MS)) {
    if (isGone()) {
      return true;
    }
    await sleep(wait);
  }
  return isGone();
}

const nowOf = async () => {
  try {
    return await processes();
  } catch {
    return [];
  }
};

export async function stopTree({ pid, ask = () => null, graceMs = GRACE_MS }) {
  const tree = treeOf(pid, await nowOf());
  const ended = () => tree.every((one) => !alive(one.pid));
  const work = tree.filter((one) => !one.asks);
  ask();
  await gone(() => (work.length > 0 ? work : tree).every((one) => !alive(one.pid)), graceMs);
  if (process.platform === 'win32' && alive(pid)) {
    await run('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).catch(() => null);
  }
  if (ended() && process.platform === 'win32') {
    return;
  }
  const now = await nowOf();
  const left = tree.filter((one) => now.some((other) => other.pid === one.pid && other.born === one.born));
  const late = left.flatMap((one) => treeOf(one.pid, now));
  const beside = now.filter((one) => one.group > 1 && one.group === pid);
  for (const one of new Set([...left, ...late, ...beside].map((found) => found.pid))) {
    kill(one);
  }
  await gone(ended, graceMs);
}
