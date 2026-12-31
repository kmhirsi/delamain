#!/usr/bin/env node
import '../skills/update-gh-board/path-only.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(import.meta.dirname, '..');
const RECIPE = path.join(import.meta.dirname, 'editor-build');
export const OUT = path.join(REPO, 'docs', 'vendor', 'monaco');
export const MANIFEST = 'manifest.json';

const WORKERS = {
  'editor.worker': 'monaco-editor/editor/editor.worker.js',
  'css.worker': 'monaco-editor/languages/features/css/css.worker.js',
  'html.worker': 'monaco-editor/languages/features/html/html.worker.js',
  'json.worker': 'monaco-editor/languages/features/json/json.worker.js',
};

const SHARED = {
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'warning',
  charset: 'utf8',
};

const patched = (dir) => ({
  name: 'patched-dompurify',
  setup(build) {
    build.onResolve({ filter: /dompurify.dompurify\.js$/ }, () => ({
      path: path.join(dir, 'node_modules', 'dompurify', 'dist', 'purify.es.mjs'),
    }));
  },
});

export function hashesOf(dir) {
  const names = readdirSync(dir)
    .filter((name) => name !== MANIFEST)
    .toSorted();
  return Object.fromEntries(
    names.map((name) => {
      const bytes = readFileSync(path.join(dir, name));
      return [name, { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }];
    }),
  );
}

function install(dir) {
  cpSync(RECIPE, dir, { recursive: true });
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: dir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
}

async function bundle(dir, out) {
  const esbuild = await import(pathToFileURL(path.join(dir, 'node_modules', 'esbuild', 'lib', 'main.js')).href);
  const { build, stop } = esbuild.default ?? esbuild;
  mkdirSync(out, { recursive: true });
  try {
    await build({
      ...SHARED,
      absWorkingDir: dir,
      entryPoints: { monaco: 'monaco.mjs' },
      outdir: out,
      outExtension: { '.js': '.mjs' },
      loader: { '.ttf': 'file' },
      assetNames: '[name]',
      plugins: [patched(dir)],
    });
    await build({
      ...SHARED,
      absWorkingDir: dir,
      entryPoints: WORKERS,
      outdir: out,
      outExtension: { '.js': '.mjs' },
    });
  } finally {
    await stop();
  }
  const { version } = JSON.parse(readFileSync(path.join(dir, 'node_modules', 'monaco-editor', 'package.json'), 'utf8'));
  cpSync(path.join(dir, 'node_modules', 'monaco-editor', 'LICENSE'), path.join(out, 'LICENSE.txt'));
  cpSync(path.join(dir, 'node_modules', 'monaco-editor', 'ThirdPartyNotices.txt'), path.join(out, 'NOTICES.txt'));
  writeFileSync(
    path.join(out, MANIFEST),
    `${JSON.stringify({ name: 'monaco-editor', version, license: 'MIT', files: hashesOf(out) }, null, 2)}\n`,
  );
}

export async function buildEditor({ check = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-editor-'));
  try {
    install(dir);
    const out = path.join(dir, 'out');
    await bundle(dir, out);
    const made = readFileSync(path.join(out, MANIFEST), 'utf8');
    if (check) {
      return made === readFileSync(path.join(OUT, MANIFEST), 'utf8');
    }
    rmSync(OUT, { recursive: true, force: true });
    cpSync(out, OUT, { recursive: true });
    return true;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const check = process.argv.includes('--check');
  const same = await buildEditor({ check });
  console.log(
    same ? (check ? 'The vendored editor is the one this recipe builds.' : `Written to ${OUT}`) : 'It differs.',
  );
  process.exitCode = same ? 0 : 1;
}
