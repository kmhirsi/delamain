// The rules of the UI view (SPEC 5.15) that a stylesheet can break, held over every stylesheet of the Web UI.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');

/** Every rule of every stylesheet under `webui/v2`: `{ file, selector, decls: { property: value } }`. */
function rules() {
  const files = readdirSync(ROOT, { recursive: true })
    .filter((name) => name.endsWith('.css'))
    .map((name) => join(ROOT, name));
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8').replaceAll(/\/\*[\s\S]*?\*\//gu, '');
    return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({
      file: relative(ROOT, file).replaceAll('\\', '/'),
      selector: match[1].trim().replaceAll(/\s+/gu, ' '),
      decls: Object.fromEntries(
        match[2]
          .split(';')
          .map((decl) => decl.split(/:(.*)/su).map((part) => part.trim()))
          .filter(([property, value]) => property && value),
      ),
    }));
  });
}

const where = (rule) => `${rule.file}: ${rule.selector}`;

test('no stylesheet writes an italic', () => {
  const italic = rules().filter((rule) => /italic|oblique/u.test(rule.decls['font-style'] ?? ''));
  assert.deepEqual(italic.map(where), []);
});

test('capitals are only the section label (11 px, 600, 0.06 em) and the wordmark', () => {
  const label = { 'font-size': '0.6875rem', 'font-weight': '600', 'letter-spacing': '0.06em' };
  const wrong = rules()
    .filter((rule) => rule.decls['text-transform'] === 'uppercase' && rule.selector !== '.brand-name')
    .filter((rule) => Object.entries(label).some(([property, value]) => rule.decls[property] !== value));
  assert.deepEqual(wrong.map(where), []);
});
