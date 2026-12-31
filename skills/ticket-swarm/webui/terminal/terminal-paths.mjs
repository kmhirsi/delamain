import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const CONTROL = /\p{Cc}/gu;
const WSL_HOST = '\\\\wsl.localhost\\';

const windowsDrive = (letter, rest) => path.win32.normalize(`${letter.toUpperCase()}:\\${rest}`);

const BY_FAMILY = {
  native: (folder) => (/^[a-z]:[\\/]/iu.test(folder) ? path.win32.normalize(folder) : null),
  msys: (folder) => {
    if (/^[a-z]:\//iu.test(folder)) {
      return path.win32.normalize(folder);
    }
    const drive = /^\/(?<letter>[a-z])(?:\/(?<rest>.*))?$/iu.exec(folder);
    return drive ? windowsDrive(drive.groups.letter, drive.groups.rest ?? '') : null;
  },
  wsl: (folder, distro) => {
    const drive = /^\/mnt\/(?<letter>[a-z])(?:\/(?<rest>.*))?$/iu.exec(folder);
    if (drive) {
      return windowsDrive(drive.groups.letter, drive.groups.rest ?? '');
    }
    if (!/^[\w.-]+$/u.test(distro ?? '') || !folder.startsWith('/')) {
      return null;
    }
    return path.win32.normalize(`${WSL_HOST}${distro}${folder}`);
  },
  posix: (folder) => (folder.startsWith('/') ? path.posix.normalize(folder) : null),
};

export function hostFolder(folder, { paths, distro }) {
  if (typeof folder !== 'string' || folder === '' || CONTROL.test(folder)) {
    CONTROL.lastIndex = 0;
    return null;
  }
  return BY_FAMILY[paths](folder, distro);
}

const textOf = (file) => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};

function headOf(folder) {
  const mark = path.join(folder, '.git');
  const found = statSync(mark, { throwIfNoEntry: false });
  if (!found) {
    return null;
  }
  if (found.isDirectory()) {
    return path.join(mark, 'HEAD');
  }
  const link = textOf(mark)?.replace(/^gitdir: /u, '');
  const target = link ? path.resolve(folder, link) : null;
  return target && !target.startsWith('\\\\') ? path.join(target, 'HEAD') : null;
}

export function branchOf(folder) {
  let at = folder;
  let head = null;
  try {
    while (at && !(head = headOf(at))) {
      const up = path.dirname(at);
      if (up === at) {
        return null;
      }
      at = up;
    }
  } catch {
    return null;
  }
  const text = head ? textOf(head)?.replaceAll(CONTROL, '') : null;
  if (!text) {
    return null;
  }
  return text.startsWith('ref: refs/heads/') ? text.slice('ref: refs/heads/'.length) : text.slice(0, 8);
}
