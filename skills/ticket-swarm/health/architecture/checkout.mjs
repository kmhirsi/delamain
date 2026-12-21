import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from '../registry/shared.mjs';
import { checkoutFiles } from './architecture.mjs';

const busy = new Map();

async function look(root, head, exec) {
  const files = await checkoutFiles(root, exec);
  const marks = await Promise.all(
    files.map((file) =>
      stat(path.join(root, file)).then(
        (one) => `${file}\0${one.size}\0${one.mtimeMs}`,
        () => `${file}\0gone`,
      ),
    ),
  );
  const hash = createHash('sha1')
    .update(`${head}\n${marks.join('\n')}`)
    .digest('hex')
    .slice(0, 12);
  return { stamp: `checkout-${hash}`, head, files };
}

async function headSha(root, exec) {
  try {
    const out = await exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    return String(out ?? '').trim() || null;
  } catch {
    return null;
  }
}

export async function checkoutOf(root, given, exec = execFile) {
  if (!existsSync(path.join(root, '.git'))) {
    return null;
  }
  const head = given === undefined ? await headSha(root, exec) : given;
  const key = `${root}\n${head}`;
  if (!busy.has(key)) {
    busy.set(
      key,
      look(root, head, exec)
        .catch(() => null)
        .finally(() => busy.delete(key)),
    );
  }
  return await busy.get(key);
}
