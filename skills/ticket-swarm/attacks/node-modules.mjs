import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { ATTACK_ROOT: root, ATTACK_COPY: copy } = process.env;
const NAMED = /^(?:[./]|[a-z][a-z\d+.-]+:)/iu;

function moved(url, from, to) {
  if (!url?.startsWith('file:')) {
    return null;
  }
  const rel = path.relative(from, fileURLToPath(url));
  const isIn = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  return isIn && !rel.split(path.sep).includes('node_modules') ? pathToFileURL(path.join(to, rel)).href : null;
}

registerHooks({
  resolve(specifier, context, next) {
    const parentURL = NAMED.test(specifier) ? null : moved(context.parentURL, copy, root);
    const found = parentURL ? next(specifier, { ...context, parentURL }) : next(specifier, context);
    const url = moved(found.url, root, copy);
    return url ? { ...found, url } : found;
  },
});
