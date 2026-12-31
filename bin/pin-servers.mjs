#!/usr/bin/env node
import '../skills/update-gh-board/path-only.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const OUT = path.resolve(import.meta.dirname, '..', 'skills', 'ticket-swarm', 'webui', 'editor', 'servers.lock.json');
const REGISTRY = 'https://registry.npmjs.org';
const AT_ONCE = 8;
const SCHEMASTORE = '7e6676295668dbac97f297c23007ca05d5c12fc2';
const COMPOSE = '2109aa20513b6aa60c40c994b7b1496911734187';

const onGitHub = (repo, tag, name) => `https://github.com/${repo}/releases/download/${tag}/${name}`;
const schema = (name, as) => ({
  url: `https://raw.githubusercontent.com/SchemaStore/schemastore/${SCHEMASTORE}/src/schemas/json/${name}`,
  kind: 'file',
  name: `schemas/${as ?? name}`,
});
const KINDS = [
  ['.zip', 'zip'],
  ['.tar.gz', 'tgz'],
  ['.gz', 'gz'],
];
const same = () => ({});
const perSystem = (names, rest = same) =>
  Object.entries(names).map(([on, url]) => {
    const kind = KINDS.find(([end]) => url.endsWith(end))?.[1] ?? 'file';
    return Object.assign({ on, url, kind }, rest(kind, on));
  });
const from = (repo, tag, names, rest) =>
  perSystem(Object.fromEntries(Object.entries(names).map(([on, name]) => [on, onGitHub(repo, tag, name)])), rest);

const shellcheck = 'v0.12.0';
const lua = '3.19.4';
const terraform = '0.39.1';
const terraformOn = (system) =>
  `https://releases.hashicorp.com/terraform-ls/${terraform}/terraform-ls_${terraform}_${system}.zip`;
const rust = '2026-12-28';
const marksman = '2026-12-18';
const clangd = '23.1.0';

const FROM_THE_REGISTRY = { '@emmetio/css-parser': '0.4.1' };

const RECIPES = {
  json: {
    version: '2026-12-31',
    files: ['package.json', 'tsconfig.json', 'jsconfig.json', 'prettierrc.json'].map((name) => schema(name)),
  },
  python: { npm: ['pyright@1.1.414'] },
  shell: {
    npm: ['bash-language-server@5.8.1'],
    files: from(
      'koalaman/shellcheck',
      shellcheck,
      {
        'win32-x64': `shellcheck-${shellcheck}.zip`,
        'win32-arm64': `shellcheck-${shellcheck}.zip`,
        'darwin-arm64': `shellcheck-${shellcheck}.darwin.aarch64.tar.gz`,
        'darwin-x64': `shellcheck-${shellcheck}.darwin.x86_64.tar.gz`,
        'linux-arm64': `shellcheck-${shellcheck}.linux.aarch64.tar.gz`,
        'linux-x64': `shellcheck-${shellcheck}.linux.x86_64.tar.gz`,
      },
      (kind) => ({ into: 'shellcheck', strip: kind === 'tgz' ? 1 : 0 }),
    ),
  },
  yaml: {
    npm: ['yaml-language-server@2.0.0'],
    files: [
      schema('github-workflow.json'),
      schema('github-action.json'),
      schema('dependabot-2.0.json', 'dependabot.json'),
      {
        url: `https://raw.githubusercontent.com/compose-spec/compose-spec/${COMPOSE}/schema/compose-spec.json`,
        kind: 'file',
        name: 'schemas/compose.json',
      },
    ],
  },
  docker: { npm: ['dockerfile-language-server-nodejs@0.15.0'] },
  vue: { npm: ['@vue/language-server@2.2.12', 'typescript@5.9.3'] },
  svelte: { npm: ['svelte-language-server@0.19.3', 'typescript@5.9.3'] },
  markdown: {
    version: marksman,
    files: from(
      'artempyanykh/marksman',
      marksman,
      {
        'win32-x64': 'marksman.exe',
        'win32-arm64': 'marksman.exe',
        'darwin-arm64': 'marksman-macos',
        'darwin-x64': 'marksman-macos',
        'linux-arm64': 'marksman-linux-arm64',
        'linux-x64': 'marksman-linux-x64',
      },
      (_kind, on) => ({ name: on.startsWith('win32') ? 'marksman.exe' : 'marksman' }),
    ),
  },
  rust: {
    version: rust,
    files: from(
      'rust-lang/rust-analyzer',
      rust,
      {
        'win32-x64': 'rust-analyzer-x86_64-pc-windows-msvc.zip',
        'win32-arm64': 'rust-analyzer-aarch64-pc-windows-msvc.zip',
        'darwin-arm64': 'rust-analyzer-aarch64-apple-darwin.gz',
        'darwin-x64': 'rust-analyzer-x86_64-apple-darwin.gz',
        'linux-arm64': 'rust-analyzer-aarch64-unknown-linux-gnu.gz',
        'linux-x64': 'rust-analyzer-x86_64-unknown-linux-gnu.gz',
      },
      (kind) => (kind === 'gz' ? { name: 'rust-analyzer' } : {}),
    ),
  },
  go: { version: 'v0.25.0' },
  c: {
    version: clangd,
    files: from(
      'clangd/clangd',
      clangd,
      {
        'win32-x64': `clangd-windows-${clangd}.zip`,
        'darwin-arm64': `clangd-mac-${clangd}.zip`,
        'darwin-x64': `clangd-mac-${clangd}.zip`,
        'linux-x64': `clangd-linux-${clangd}.zip`,
      },
      () => ({ strip: 1 }),
    ),
  },
  java: {
    version: '1.64.0',
    files: [
      {
        url: 'https://download.eclipse.org/jdtls/milestones/1.64.0/jdt-language-server-1.64.0-202612071418.tar.gz',
        kind: 'tgz',
      },
    ],
  },
  csharp: {
    version: '0.28.0',
    files: [
      {
        url: 'https://api.nuget.org/v3-flatcontainer/csharp-ls/0.28.0/csharp-ls.0.28.0.nupkg',
        kind: 'zip',
        only: 'tools/net10.0/any/',
        strip: 3,
      },
    ],
  },
  php: {
    version: '2026.11.22.0',
    files: [
      { url: onGitHub('phpactor/phpactor', '2026.11.22.0', 'phpactor.phar'), kind: 'file', name: 'phpactor.phar' },
    ],
  },
  terraform: {
    version: terraform,
    files: perSystem({
      'win32-x64': terraformOn('windows_amd64'),
      'win32-arm64': terraformOn('windows_arm64'),
      'darwin-arm64': terraformOn('darwin_arm64'),
      'darwin-x64': terraformOn('darwin_amd64'),
      'linux-arm64': terraformOn('linux_arm64'),
      'linux-x64': terraformOn('linux_amd64'),
    }),
  },
  lua: {
    version: lua,
    files: from('LuaLS/lua-language-server', lua, {
      'win32-x64': `lua-language-server-${lua}-win32-x64.zip`,
      'darwin-arm64': `lua-language-server-${lua}-darwin-arm64.tar.gz`,
      'darwin-x64': `lua-language-server-${lua}-darwin-x64.tar.gz`,
      'linux-arm64': `lua-language-server-${lua}-linux-arm64.tar.gz`,
      'linux-x64': `lua-language-server-${lua}-linux-x64.tar.gz`,
    }),
  },
};

async function bytesOf(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${url} answered ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function eachOf(rows, run) {
  const out = [];
  const left = rows.entries();
  const work = async () => {
    for await (const [i, row] of left) {
      out[i] = await run(row);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return out;
}

const hashOf = (name, bytes) => `${name}-${createHash(name).update(bytes).digest('base64')}`;

function packagesOf(wanted) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-pin-'));
  try {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, overrides: FROM_THE_REGISTRY }));
    execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', ...wanted], {
      cwd: dir,
      stdio: 'ignore',
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    return Object.entries(JSON.parse(readFileSync(path.join(dir, 'package-lock.json'), 'utf8')).packages).filter(
      ([at, one]) => at !== '' && !one.optional,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pinPackages = (wanted) =>
  eachOf(packagesOf(wanted), async ([at, { resolved, integrity }]) => {
    if (!resolved.startsWith(`${REGISTRY}/`)) {
      throw new Error(`${at} does not come from the registry.`);
    }
    const bytes = await bytesOf(resolved);
    const [name] = integrity.split('-');
    if (hashOf(name, bytes) !== integrity) {
      throw new Error(`${resolved} is not what the registry promised.`);
    }
    return { url: resolved, bytes: bytes.length, sum: integrity, kind: 'tgz', into: at, strip: 1 };
  });

const pinFiles = (files) =>
  eachOf(files, async (one) => {
    const bytes = await bytesOf(one.url);
    return { ...one, bytes: bytes.length, sum: hashOf('sha256', bytes) };
  });

const wanted = process.argv.slice(2);
const lock = wanted.length > 0 ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
for await (const [id, { version, npm, files = [] }] of Object.entries(RECIPES)) {
  if (wanted.length > 0 && !wanted.includes(id)) {
    continue;
  }
  lock[id] = {
    version: version ?? npm[0].slice(npm[0].lastIndexOf('@') + 1),
    files: [...(npm ? await pinPackages(npm) : []), ...(await pinFiles(files))],
  };
  console.log(`${id} ${lock[id].version}: ${lock[id].files.length} files`);
}
const rows = Object.entries(lock).map(
  ([id, { version, files }]) =>
    `  ${JSON.stringify(id)}: { "version": ${JSON.stringify(version)}, "files": [${files.map((one) => `\n    ${JSON.stringify(one)}`).join(',')}\n  ] }`,
);
writeFileSync(OUT, `{\n${rows.join(',\n')}\n}\n`);
