import { readFileSync } from 'node:fs';

const SHEET = new URL('shell.css', import.meta.url);

export function shellTokens() {
  return readFileSync(SHEET, 'utf8')
    .match(/^:root(?:\[data-theme='(?:light|dark)'\])? \{[^}]*\}/gmu)
    .join('\n');
}
