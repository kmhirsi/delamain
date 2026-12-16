// The config of a UI census, `ui-census.json` at the repo root (docs/UI-CENSUS.md), and the globs its lines match with.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const escape = (text) => text.replaceAll(/[.+^${}()|[\]\\]/gu, String.raw`\$&`);

/** The regular expression of a glob: `**` across folders, `*` within one, `?` one character. */
export function globToRegExp(glob) {
  const source = glob
    .split('**')
    .map((part) =>
      part
        .split('*')
        .map((piece) => escape(piece).replaceAll('?', '[^/]'))
        .join('[^/]*'),
    )
    .join('.*');
  return new RegExp(`^${source}$`, 'u');
}

/** The exclusions of a config as the census takes them. */
export const excludeOf = (config) => (config.exclude ?? []).map((line) => globToRegExp(line.match));

/** The config of `root`, or an empty one. */
export function configOf(root, file = 'ui-census.json') {
  try {
    return JSON.parse(readFileSync(path.resolve(root, file), 'utf8'));
  } catch {
    return {};
  }
}
