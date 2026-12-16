import { readFileSync } from 'node:fs';
import path from 'node:path';

const escape = (text) => text.replaceAll(/[.+^${}()|[\]\\]/gu, String.raw`\$&`);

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

export const excludeOf = (config) => (config.exclude ?? []).map((line) => globToRegExp(line.match));

export function configOf(root, file = 'ui-census.json') {
  try {
    return JSON.parse(readFileSync(path.resolve(root, file), 'utf8'));
  } catch {
    return {};
  }
}
