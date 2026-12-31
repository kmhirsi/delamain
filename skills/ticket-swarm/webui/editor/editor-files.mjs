import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { RefusalError } from '../server/webui-http.mjs';
import { decode, encode, endsOf, hashOf, plainOf, withEndsOf } from './editor-text.mjs';
import { placeIn } from './editor-paths.mjs';

export const EDIT_MAX = 20 * 1024 * 1024;
const PICTURE = /\.(?:png|jpe?g|gif|webp|pdf)$/iu;
const PACKAGE = /(?:^|\/)node_modules\//u;
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

const statOf = (full) => statSync(full, { throwIfNoEntry: false });

function describe(bytes) {
  const found = decode(bytes);
  if (found === null) {
    return { kind: 'binary' };
  }
  const { text, encoding, bom } = found;
  const { name, mixed } = endsOf(text);
  return {
    kind: 'text',
    text,
    hash: hashOf(bytes),
    encoding,
    bom,
    eol: name,
    mixed,
    kept: encode(text, { encoding, bom }).equals(bytes),
  };
}

export function readForEdit(root, file) {
  const at = placeIn(root, file);
  const info = statOf(at.full);
  if (!info?.isFile()) {
    throw new RefusalError(404, 'There is no such file. It may have been moved or deleted.');
  }
  const base = { path: at.rel, size: info.size };
  if (PICTURE.test(at.rel)) {
    return { ...base, kind: 'picture' };
  }
  if (info.size > EDIT_MAX) {
    return { ...base, kind: 'large' };
  }
  return { ...base, ...describe(readFileSync(at.full)) };
}

export function whyReadOnly(view) {
  if (PACKAGE.test(view.path)) {
    return 'This file belongs to an installed package.';
  }
  return view.kept === false ? 'Some bytes of this file are no text, and a save would lose them.' : null;
}

export function hashNow(root, file) {
  try {
    const { full } = placeIn(root, file);
    const info = statOf(full);
    return info?.isFile() && info.size <= EDIT_MAX ? hashOf(readFileSync(full)) : null;
  } catch {
    return null;
  }
}

function writeWhole(full, bytes, mode) {
  const tmp = path.join(path.dirname(full), `.${path.basename(full)}.${randomBytes(4).toString('hex')}.delamain-tmp`);
  const fd = openSync(tmp, 'wx', mode);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return tmp;
}

export function saveFile(root, { path: file, text, hash = null, force = false }, { rename = undefined } = {}) {
  if (typeof text !== 'string' || (hash !== null && typeof hash !== 'string')) {
    throw new RefusalError(400, 'Send the text of the file and the hash it was read with.');
  }
  const at = placeIn(root, file);
  const info = statOf(at.full);
  if (info && !info.isFile()) {
    throw new RefusalError(409, 'There is a folder of this name.');
  }
  if (info && info.size > EDIT_MAX) {
    throw new RefusalError(413, 'This file is too large to change here.');
  }
  const before = info ? readFileSync(at.full) : null;
  const now = before ? hashOf(before) : null;
  if (now !== hash && !(force && now === null)) {
    return { saved: false, gone: before === null, ...(before ? describe(before) : {}) };
  }
  const was = before ? describe(before) : { kind: 'text', text: '', encoding: 'utf-8', bom: false, kept: true };
  const why = was.kind === 'text' ? whyReadOnly({ path: at.real, ...was }) : 'This file is not text.';
  if (why) {
    throw new RefusalError(403, why);
  }
  const bytes = encode(withEndsOf(plainOf(text), was.text), was);
  if (bytes.length > EDIT_MAX) {
    throw new RefusalError(413, 'This file is too large to change here.');
  }
  if (before?.equals(bytes)) {
    return { saved: true, hash: now, same: true };
  }
  const tmp = writeWhole(at.full, bytes, info?.mode ?? 0o666);
  try {
    if (info) {
      chmodSync(tmp, info.mode);
    }
    if (hashNow(root, file) !== now) {
      const late = statOf(at.full) ? describe(readFileSync(at.full)) : null;
      return { saved: false, gone: late === null, ...late };
    }
    renameRetry(tmp, at.full, { tries: 6, pauseMs: 60, ...(rename ? { rename } : {}) });
  } catch (error) {
    throw HELD.has(error.code)
      ? new RefusalError(423, 'Another program holds this file, so it was not saved. Try again in a moment.')
      : error;
  } finally {
    rmSync(tmp, { force: true });
  }
  return { saved: true, hash: hashOf(bytes) };
}

const merge = (dir) =>
  new Promise((resolve, reject) => {
    const args = ['merge-file', '-p', '-L', 'Yours', '-L', 'Before', '-L', 'On disk', 'mine', 'base', 'theirs'];
    execFile('git', args, { cwd: dir, windowsHide: true, maxBuffer: 4 * EDIT_MAX }, (error, out) => {
      if (error && !(error.code > 0 && error.code < 128)) {
        reject(new RefusalError(500, 'Git could not merge the two versions.'));
      } else {
        resolve({ text: out, conflicts: error ? error.code : 0 });
      }
    });
  });

export async function mergeTexts({ base, mine, theirs }) {
  if (![base, mine, theirs].every((one) => typeof one === 'string')) {
    throw new RefusalError(400, 'Send the three versions of the file.');
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-merge-'));
  try {
    for (const [name, text] of Object.entries({ base, mine, theirs })) {
      writeFileSync(path.join(dir, name), plainOf(text));
    }
    return await merge(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
