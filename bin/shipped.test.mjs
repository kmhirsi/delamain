import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const LOADS =
  /^\s*(?:import|export)\s[^;'"]*?from\s*['"](?<from>[^'"\n]+)['"]|^\s*import\s*['"](?<bare>[^'"\n]+)['"]|\bimport\(\s*['"](?<late>[^'"\n]+)['"]\s*\)/gmu;

const named = (rule) => (file) =>
  rule.startsWith('**/*') ? file.endsWith(rule.slice(4)) : file === rule || file.startsWith(rule);

function shippedFiles() {
  const left = PKG.files.filter((rule) => rule.startsWith('!')).map((rule) => named(rule.slice(1)));
  const kept = PKG.files.filter((rule) => !rule.startsWith('!')).map(named);
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'bin', 'skills', 'agents'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter(
      (file) =>
        file && existsSync(path.join(ROOT, file)) && kept.some((is) => is(file)) && !left.some((is) => is(file)),
    );
}

const packageOf = (name) =>
  name
    .split('/')
    .slice(0, name.startsWith('@') ? 2 : 1)
    .join('/');

void test('a file of the npm package loads only files and packages that an install has', () => {
  const files = shippedFiles();
  const shipped = new Set(files);
  assert.ok(shipped.has('bin/cli.mjs') && shipped.size > 500, `${shipped.size} files`);
  const missing = files
    .filter((file) => file.endsWith('.mjs'))
    .flatMap((file) =>
      [...readFileSync(path.join(ROOT, file), 'utf8').matchAll(LOADS)].flatMap(({ groups }) => {
        const name = groups.from ?? groups.bare ?? groups.late;
        if (name.startsWith('.')) {
          const to = path.posix.join(path.posix.dirname(file), name);
          return groups.late || shipped.has(to) ? [] : [`${file} loads ${to}, which is not in the package`];
        }
        const known = isBuiltin(name) || Object.hasOwn(PKG.dependencies, packageOf(name));
        return known || name.startsWith('/') ? [] : [`${file} loads ${name}, which is not a dependency`];
      }),
    );
  assert.deepEqual(missing, []);
});
