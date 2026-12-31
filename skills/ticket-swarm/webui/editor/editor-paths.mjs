import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { RefusalError } from '../server/webui-http.mjs';

const PATH_MAX = 1024;
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9¹²³])(?:\.|$)/iu;
const UNSEEN = /[\p{Cc}\p{Cf}]/gu;
const WINDOWS_BAD = /[<>:"|?*]/u;

const refuse = (words) => {
  throw new RefusalError(403, words);
};

const isGit = (name) => {
  const plain = name
    .replaceAll(UNSEEN, '')
    .replace(/[. ]+$/u, '')
    .toLowerCase();
  return plain === '.git' || /^git~\d+$/u.test(plain);
};

export function relativeOf(file, { platform = process.platform } = {}) {
  if (typeof file !== 'string' || file === '' || file.length > PATH_MAX) {
    throw new RefusalError(400, 'Send the path of a file.');
  }
  if (file.includes('\0') || file.includes('\\') || file.startsWith('/') || /^[a-z]:/iu.test(file)) {
    refuse('Only a path inside the repo works here.');
  }
  const names = file.split('/');
  if (names.some((name) => name === '' || name === '.' || name === '..')) {
    refuse('Only a path inside the repo works here.');
  }
  if (names.some(isGit)) {
    refuse('The files of git itself are not opened or changed here.');
  }
  if (names.some((name) => name.replaceAll(UNSEEN, '') !== name)) {
    refuse('This name has characters that cannot be seen.');
  }
  if (
    platform === 'win32' &&
    names.some((name) => WINDOWS_BAD.test(name) || /[. ]$/u.test(name) || DEVICE.test(name))
  ) {
    refuse('Windows does not take this as the name of a file.');
  }
  return names.join('/');
}

const inside = (root, full) => {
  const rel = path.relative(root, full);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel : null;
};

function realOf(full) {
  try {
    return realpathSync.native(full);
  } catch {
    return null;
  }
}

function nearestReal(full) {
  const rest = [];
  let at = full;
  while (!existsSync(at)) {
    if (lstatSync(at, { throwIfNoEntry: false })) {
      refuse('This is a link that leads nowhere.');
    }
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
  return path.join(realOf(at) ?? refuse('This file cannot be reached.'), ...rest);
}

export function placeIn(root, file, options) {
  const rel = relativeOf(file, options);
  const home = realOf(root) ?? refuse('The repo cannot be reached.');
  const full = nearestReal(path.join(home, ...rel.split('/')));
  const real = inside(home, full);
  if (real === null) {
    refuse('This leads out of the repo, so it is not opened or changed here.');
  }
  if (real.split(path.sep).some(isGit)) {
    refuse('The files of git itself are not opened or changed here.');
  }
  return { rel, full, real: real.split(path.sep).join('/'), home };
}
