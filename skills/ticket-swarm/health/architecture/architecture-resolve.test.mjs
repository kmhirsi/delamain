import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usesOf } from './architecture-uses.mjs';
import { readJsonc } from './architecture-resolve.mjs';

const parser = await import('oxc-parser');

function importsOf(texts) {
  const files = Object.entries(texts).map(([path, text]) => ({ path, text }));
  return usesOf({ files, parts: [], parser }).imports;
}

const of = (imports, file) => imports.filter((one) => one.file === file).map((one) => one.target ?? one.package);

test('readJsonc reads a config with comments and trailing commas', () => {
  const text = ['{', '  // the paths', '  "a": "http://x", /* note */', '  "b": [1, 2,],', '}', ''].join('\n');
  assert.deepEqual(readJsonc(text), { a: 'http://x', b: [1, 2] });
  assert.equal(readJsonc('{ nope'), null);
});

test('a tsconfig path alias resolves to the tracked file', () => {
  const imports = importsOf({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'], '~lib': ['src/lib/index.ts'] } },
    }),
    'src/lib/index.ts': 'export const x = 1;',
    'src/lib/util.ts': 'export const y = 1;',
    'src/app.ts': "import { y } from '@/lib/util';\nimport { x } from '~lib';\nimport React from 'react';\n",
  });
  assert.deepEqual(of(imports, 'src/app.ts'), ['src/lib/util.ts', 'src/lib/index.ts', 'react']);
});

test('baseUrl alone resolves a bare name that is a tracked file', () => {
  const imports = importsOf({
    'jsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }',
    'src/components/Button.jsx': 'export default () => null;',
    'src/App.jsx': "import Button from 'components/Button';\nimport lodash from 'lodash';\n",
  });
  assert.deepEqual(of(imports, 'src/App.jsx'), ['src/components/Button.jsx', 'lodash']);
});

test('paths without baseUrl are taken from the folder of the config, and the nearest config wins', () => {
  const imports = importsOf({
    'tsconfig.base.json': JSON.stringify({ compilerOptions: { paths: { '@shared/*': ['packages/shared/src/*'] } } }),
    'packages/shared/src/math.ts': 'export const add = 1;',
    'apps/web/tsconfig.json': '{ "extends": "../../tsconfig.base.json" }',
    'apps/web/src/page.ts': "import { add } from '@shared/math';\n",
    'apps/api/tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    'apps/api/src/db.ts': 'export const db = 1;',
    'apps/api/src/server.ts': "import { db } from '@/db';\n",
  });
  assert.deepEqual(of(imports, 'apps/web/src/page.ts'), ['packages/shared/src/math.ts']);
  assert.deepEqual(of(imports, 'apps/api/src/server.ts'), ['apps/api/src/db.ts']);
});

test('a tsconfig that only references others takes the paths of the one that has them', () => {
  const imports = importsOf({
    'tsconfig.json': JSON.stringify({
      files: [],
      references: [{ path: './tsconfig.node.json' }, { path: './tsconfig.app.json' }],
    }),
    'tsconfig.node.json': '{ "compilerOptions": {} }',
    'tsconfig.app.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./src/*'] } } }),
    'src/lib/utils.ts': 'export const cn = 1;',
    'src/main.tsx': "import { cn } from '@/lib/utils';\n",
  });
  assert.deepEqual(of(imports, 'src/main.tsx'), ['src/lib/utils.ts']);
});

test('an @/ import with no config tries src, and is never an outside package', () => {
  const imports = importsOf({
    'src/store.js': 'export const s = 1;',
    'src/page.js': "import { s } from '@/store';\nimport { gone } from '@/missing';\n",
  });
  assert.deepEqual(of(imports, 'src/page.js'), ['src/store.js']);
});

test('a workspace package resolves to its source entry and its subpaths', () => {
  const imports = importsOf({
    'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*'] }),
    'packages/ui/package.json': JSON.stringify({ name: '@acme/ui', main: 'dist/index.js' }),
    'packages/ui/src/index.ts': 'export const Button = 1;',
    'packages/ui/src/theme.ts': 'export const theme = 1;',
    'packages/core/package.json': JSON.stringify({ name: 'core', exports: { '.': { import: './lib/main.mjs' } } }),
    'packages/core/lib/main.mjs': 'export const run = 1;',
    'apps/web/page.ts':
      "import { Button } from '@acme/ui';\nimport { theme } from '@acme/ui/theme';\nimport { run } from 'core';\n",
  });
  assert.deepEqual(of(imports, 'apps/web/page.ts'), [
    'packages/ui/src/index.ts',
    'packages/ui/src/theme.ts',
    'packages/core/lib/main.mjs',
  ]);
});

test('pnpm workspaces are read from pnpm-workspace.yaml', () => {
  const imports = importsOf({
    'pnpm-workspace.yaml': 'packages:\n  - \'libs/*\'\n  - "!libs/old"\n',
    'libs/kit/package.json': JSON.stringify({ name: 'kit' }),
    'libs/kit/index.js': 'export const k = 1;',
    'app.js': "import { k } from 'kit';\n",
  });
  assert.deepEqual(of(imports, 'app.js'), ['libs/kit/index.js']);
});

test('a # subpath import resolves through the imports of the nearest package.json', () => {
  const imports = importsOf({
    'package.json': JSON.stringify({
      name: 'tool',
      imports: { '#lib/*': './src/lib/*.js', '#db': { node: './src/db.js' } },
    }),
    'src/lib/log.js': 'export const log = 1;',
    'src/db.js': 'export const db = 1;',
    'src/main.js': "import { log } from '#lib/log';\nimport { db } from '#db';\n",
  });
  assert.deepEqual(of(imports, 'src/main.js'), ['src/lib/log.js', 'src/db.js']);
});

test('a re-export through an alias passes its names on', () => {
  const files = Object.entries({
    'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    'src/lib/a.ts': 'export const one = 1;',
    'src/lib/index.ts': "export * from '@/lib/a';",
  }).map(([path, text]) => ({ path, text }));
  const { exports } = usesOf({ files, parts: [], parser });
  assert.deepEqual(exports.find((one) => one.file === 'src/lib/index.ts').names, ['one']);
});
