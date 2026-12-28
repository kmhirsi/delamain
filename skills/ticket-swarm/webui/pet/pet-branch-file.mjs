import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { branchesOf } from '../codebase/webui-codebase.mjs';
import { VIEW_MAX, textView } from './pet-look.mjs';
import { inRoot, PetError } from './pet-prompt.mjs';

const BLOB_MAX = 8 * 1024 * 1024;
const run = promisify(execFile);

const git = async (root, args) => {
  const { stdout } = await run('git', ['--no-replace-objects', '-C', root, ...args], {
    encoding: 'buffer',
    maxBuffer: BLOB_MAX,
    windowsHide: true,
  });
  return stdout;
};

export async function branchFileView(root, branch, file) {
  const at = inRoot(root, file);
  if (!at) {
    throw new PetError(403, 'This file is outside the repo, so it is not shown here.');
  }
  const found = (await branchesOf(root))?.branches.find((one) => one.name === branch);
  if (!found) {
    throw new PetError(404, 'There is no such local branch.');
  }
  const blob = `${found.sha}:./${at.rel.split(path.sep).join('/')}`;
  const size = Number(await git(root, ['cat-file', '-s', blob]).catch(() => Number.NaN));
  const kind = Number.isNaN(size) ? '' : String(await git(root, ['cat-file', '-t', blob])).trim();
  if (kind !== 'blob') {
    throw new PetError(404, `There is no such file on ${branch}.`);
  }
  if (size > BLOB_MAX) {
    throw new PetError(413, `This file is too big to show from ${branch}. Check it out to read it.`);
  }
  const bytes = await git(root, ['cat-file', 'blob', blob]);
  const text = bytes.toString('utf8');
  const first = text.slice(0, text.lastIndexOf('\n', VIEW_MAX) + 1) || text.slice(0, VIEW_MAX);
  return textView({ path: at.rel, size }, text.length > VIEW_MAX ? first : text, text.length > VIEW_MAX);
}
