import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WIN = process.platform === 'win32';
const exe = (name) => (WIN ? `${name}.exe` : name);
const NPM = 'the npm registry';
const byNode = (file, ...args) => ({ command: process.execPath, args: [file, ...args] });
const inModules = (dir, ...steps) => path.join(dir, 'node_modules', ...steps);
const uriOf = (...steps) => pathToFileURL(path.join(...steps)).href;

const SCRIPTS = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
};

function typescriptServer() {
  try {
    const main = createRequire(import.meta.url).resolve('typescript/package.json');
    const own = createRequire(main).resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`);
    const command = path.join(path.dirname(own), 'lib', exe('tsc'));
    return existsSync(command) ? { command, args: ['--lsp', '--stdio'] } : null;
  } catch {
    return null;
  }
}

const SCHEMAS = {
  'github-workflow.json': ['.github/workflows/*.yml', '.github/workflows/*.yaml'],
  'github-action.json': ['action.yml', 'action.yaml'],
  'dependabot.json': ['.github/dependabot.yml', '.github/dependabot.yaml'],
  'compose.json': ['compose.yml', 'compose.yaml', 'docker-compose*.yml', 'docker-compose*.yaml'],
};

export const JSON_SCHEMAS = {
  'package.json': ['package.json'],
  'tsconfig.json': ['tsconfig.json', 'tsconfig.*.json'],
  'jsconfig.json': ['jsconfig.json'],
  'prettierrc.json': ['.prettierrc', '.prettierrc.json'],
};
const KNOWN = new Set(Object.values(JSON_SCHEMAS).flat());

export function hasSchema(file) {
  const name = path.posix.basename(file);
  return KNOWN.has(name) || /^tsconfig\..+\.json$/u.test(name);
}

function jdtls(dir, home) {
  const jar = readdirSync(path.join(dir, 'plugins')).find((name) =>
    /^org\.eclipse\.equinox\.launcher_.+\.jar$/u.test(name),
  );
  const system = { win32: 'win', darwin: process.arch === 'arm64' ? 'mac_arm' : 'mac' }[process.platform];
  return {
    command: 'java',
    args: [
      '-Declipse.application=org.eclipse.jdt.ls.core.id1',
      '-Dosgi.bundles.defaultStartLevel=4',
      '-Declipse.product=org.eclipse.jdt.ls.core.product',
      '-Djava.import.generatesMetadataFilesAtProjectRoot=false',
      '-Dosgi.checkConfiguration=true',
      `-Dosgi.sharedConfiguration.area=${path.join(dir, `config_${system ?? 'linux'}`)}`,
      '-Dosgi.sharedConfiguration.area.readOnly=true',
      '-Dosgi.configuration.cascaded=true',
      '-Xmx1G',
      '--add-modules=ALL-SYSTEM',
      '--add-opens',
      'java.base/java.util=ALL-UNNAMED',
      '--add-opens',
      'java.base/java.lang=ALL-UNNAMED',
      '-jar',
      path.join(dir, 'plugins', jar),
      '-configuration',
      path.join(home, 'config'),
      '-data',
      path.join(home, 'data'),
    ],
  };
}

const JAVA = {
  name: 'Java 21 or later',
  program: 'java',
  args: ['-version'],
  version: /version "(?<n>\d+)/gu,
  least: 21,
  href: 'https://adoptium.net',
};
const DOTNET = {
  name: 'the .NET 10 SDK',
  program: 'dotnet',
  args: ['--list-sdks'],
  version: /^(?<n>\d+)\./gmu,
  least: 10,
  href: 'https://dotnet.microsoft.com/download',
};
const GO = {
  name: 'Go',
  program: 'go',
  args: ['version'],
  version: /go(?<n>\d+\.\d+)/gu,
  least: 1,
  href: 'https://go.dev/dl/',
};
const PHP = {
  name: 'PHP 8.1 or later',
  program: 'php',
  args: ['--version'],
  version: /PHP (?<n>\d+\.\d+)/gu,
  least: 8.1,
  href: 'https://www.php.net',
};
const CARGO = {
  name: 'Rust with Cargo',
  program: 'cargo',
  args: ['--version'],
  version: /cargo (?<n>\d+\.\d+)/gu,
  least: 1,
  href: 'https://rustup.rs',
};

const FULL = 'Suggestions, docs, errors, go to definition and rename';

export const LANGUAGES = [
  {
    id: 'typescript',
    name: 'JavaScript and TypeScript',
    ids: SCRIPTS,
    own: true,
    server: 'TypeScript',
    find: typescriptServer,
  },
  { id: 'html', name: 'HTML', ids: { html: 'html', htm: 'html' }, inside: true },
  { id: 'css', name: 'CSS, SCSS and Less', ids: { css: 'css', scss: 'scss', less: 'less' }, inside: true },
  {
    id: 'json',
    name: 'JSON',
    ids: { json: 'json', jsonc: 'jsonc' },
    inside: true,
    offer: {
      server: 'JSON schemas',
      gives: 'Suggestions, docs and checks for package.json, tsconfig.json, jsconfig.json and .prettierrc.json',
      licence: 'Apache-2.0',
      from: 'SchemaStore on GitHub',
      href: 'https://github.com/SchemaStore/schemastore',
    },
  },
  {
    id: 'python',
    name: 'Python',
    ids: { py: 'python', pyi: 'python' },
    onPath: [['basedpyright-langserver', '--stdio'], ['pyright-langserver', '--stdio'], ['pylsp']],
    offer: {
      server: 'Pyright',
      gives: FULL,
      licence: 'MIT',
      from: NPM,
      href: 'https://github.com/microsoft/pyright',
      run: (dir) => byNode(inModules(dir, 'pyright', 'langserver.index.js'), '--stdio'),
    },
  },
  {
    id: 'shell',
    name: 'Shell',
    ids: { sh: 'shellscript', bash: 'shellscript' },
    onPath: [['bash-language-server', 'start']],
    offer: {
      server: 'Bash Language Server and ShellCheck',
      gives: 'Suggestions, docs of commands, go to definition, and the checks of ShellCheck',
      licence: 'MIT and GPL-3.0',
      from: `${NPM} and GitHub`,
      href: 'https://github.com/bash-lsp/bash-language-server',
      run: (dir) => ({
        ...byNode(inModules(dir, 'bash-language-server', 'out', 'cli.js'), 'start'),
        settings: { bashIde: { shellcheckPath: path.join(dir, 'shellcheck', exe('shellcheck')) } },
      }),
    },
  },
  {
    id: 'yaml',
    name: 'YAML',
    ids: { yml: 'yaml', yaml: 'yaml' },
    onPath: [['yaml-language-server', '--stdio']],
    offer: {
      server: 'YAML Language Server',
      gives: 'Checks, and suggestions and docs for GitHub workflows, actions, Dependabot and Docker Compose',
      licence: 'MIT and Apache-2.0',
      from: `${NPM} and SchemaStore`,
      href: 'https://github.com/redhat-developer/yaml-language-server',
      run: (dir) => ({
        ...byNode(inModules(dir, 'yaml-language-server', 'bin', 'yaml-language-server'), '--stdio'),
        settings: {
          yaml: {
            validate: true,
            hover: true,
            completion: true,
            schemaStore: { enable: false },
            schemas: Object.fromEntries(
              Object.entries(SCHEMAS).map(([name, globs]) => [uriOf(dir, 'schemas', name), globs]),
            ),
          },
        },
      }),
    },
  },
  {
    id: 'docker',
    name: 'Dockerfile',
    ids: { dockerfile: 'dockerfile' },
    names: /^(?:dockerfile|containerfile)(?:\..+)?$/iu,
    onPath: [['docker-langserver', '--stdio']],
    offer: {
      server: 'Dockerfile Language Server',
      gives: 'Suggestions, docs of instructions and checks',
      licence: 'MIT',
      from: NPM,
      href: 'https://github.com/rcjsuen/dockerfile-language-server',
      run: (dir) => byNode(inModules(dir, 'dockerfile-language-server-nodejs', 'bin', 'docker-langserver'), '--stdio'),
    },
  },
  {
    id: 'vue',
    name: 'Vue',
    ids: { vue: 'vue' },
    onPath: [],
    offer: {
      server: 'Vue Language Server',
      gives: 'Props and events of components, suggestions, docs, errors and rename',
      licence: 'MIT and Apache-2.0',
      from: NPM,
      href: 'https://github.com/vuejs/language-tools',
      run: (dir) => ({
        ...byNode(inModules(dir, '@vue', 'language-server', 'bin', 'vue-language-server.js'), '--stdio'),
        settings: {
          start: { typescript: { tsdk: inModules(dir, 'typescript', 'lib') }, vue: { hybridMode: false } },
        },
      }),
    },
  },
  {
    id: 'svelte',
    name: 'Svelte',
    ids: { svelte: 'svelte' },
    onPath: [['svelteserver', '--stdio']],
    offer: {
      server: 'Svelte Language Server',
      gives: 'Props of components, suggestions, docs, errors and rename',
      licence: 'MIT and Apache-2.0',
      from: NPM,
      href: 'https://github.com/sveltejs/language-tools',
      run: (dir) => byNode(inModules(dir, 'svelte-language-server', 'bin', 'server.js'), '--stdio'),
    },
  },
  {
    id: 'markdown',
    name: 'Markdown',
    ids: { md: 'markdown', markdown: 'markdown' },
    onPath: [['marksman', 'server']],
    offer: {
      server: 'Marksman',
      gives: 'Suggestions and checks for links between documents, and an outline',
      licence: 'MIT',
      from: 'GitHub',
      href: 'https://github.com/artempyanykh/marksman',
      run: (dir) => ({ command: path.join(dir, exe('marksman')), args: ['server'] }),
    },
  },
  {
    id: 'rust',
    name: 'Rust',
    ids: { rs: 'rust' },
    onPath: [['rust-analyzer']],
    probe: ['--version'],
    offer: {
      server: 'rust-analyzer',
      gives: FULL,
      licence: 'MIT or Apache-2.0',
      from: 'GitHub',
      href: 'https://github.com/rust-lang/rust-analyzer',
      needs: CARGO,
      run: (dir) => ({ command: path.join(dir, exe('rust-analyzer')), args: [] }),
    },
  },
  {
    id: 'go',
    name: 'Go',
    ids: { go: 'go' },
    onPath: [['gopls']],
    probe: ['version'],
    offer: {
      server: 'gopls',
      gives: FULL,
      licence: 'BSD-3-Clause',
      from: 'the Go module proxy, built here by your Go',
      href: 'https://go.dev/gopls',
      needs: GO,
      module: 'golang.org/x/tools/gopls',
      run: (dir) => ({ command: path.join(dir, exe('gopls')), args: [] }),
    },
  },
  {
    id: 'c',
    name: 'C and C++',
    ids: { c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp' },
    onPath: [['clangd', '--log=error']],
    probe: ['--version'],
    offer: {
      server: 'clangd',
      gives: FULL,
      licence: 'Apache-2.0 with LLVM exceptions',
      from: 'GitHub',
      href: 'https://github.com/clangd/clangd',
      run: (dir) => ({ command: path.join(dir, 'bin', exe('clangd')), args: ['--log=error'] }),
    },
  },
  {
    id: 'java',
    name: 'Java',
    ids: { java: 'java' },
    onPath: [['jdtls']],
    offer: {
      server: 'Eclipse JDT Language Server',
      gives: FULL,
      licence: 'EPL-2.0',
      from: 'eclipse.org',
      href: 'https://github.com/eclipse-jdtls/eclipse.jdt.ls',
      needs: JAVA,
      run: jdtls,
    },
  },
  {
    id: 'csharp',
    name: 'C#',
    ids: { cs: 'csharp' },
    onPath: [['csharp-ls']],
    offer: {
      server: 'csharp-ls',
      gives: FULL,
      licence: 'MIT',
      from: 'nuget.org',
      href: 'https://github.com/razzmatazz/csharp-language-server',
      needs: DOTNET,
      run: (dir) => ({ command: 'dotnet', args: [path.join(dir, 'CSharpLanguageServer.dll')] }),
    },
  },
  {
    id: 'php',
    name: 'PHP',
    ids: { php: 'php', phtml: 'php' },
    onPath: [['phpactor', 'language-server']],
    offer: {
      server: 'Phpactor',
      gives: FULL,
      licence: 'MIT',
      from: 'GitHub',
      href: 'https://github.com/phpactor/phpactor',
      needs: PHP,
      run: (dir) => ({ command: 'php', args: [path.join(dir, 'phpactor.phar'), 'language-server'] }),
    },
  },
  {
    id: 'terraform',
    name: 'Terraform',
    ids: { tf: 'terraform', tfvars: 'terraform-vars' },
    onPath: [['terraform-ls', 'serve']],
    probe: ['version'],
    offer: {
      server: 'Terraform Language Server',
      gives: 'Suggestions, docs, checks and go to definition',
      licence: 'MPL-2.0',
      from: 'hashicorp.com',
      href: 'https://github.com/hashicorp/terraform-ls',
      run: (dir) => ({ command: path.join(dir, exe('terraform-ls')), args: ['serve'] }),
    },
  },
  {
    id: 'lua',
    name: 'Lua',
    ids: { lua: 'lua' },
    onPath: [['lua-language-server']],
    probe: ['--version'],
    offer: {
      server: 'Lua Language Server',
      gives: FULL,
      licence: 'MIT',
      from: 'GitHub',
      href: 'https://github.com/LuaLS/lua-language-server',
      run: (dir, home) => ({
        command: path.join(dir, 'bin', exe('lua-language-server')),
        args: [`--logpath=${path.join(home, 'log')}`, `--metapath=${path.join(home, 'meta')}`],
      }),
    },
  },
  {
    id: 'ruby',
    name: 'Ruby',
    ids: { rb: 'ruby', gemspec: 'ruby' },
    onPath: [['solargraph', 'stdio']],
    without: 'Solargraph needs the gems of your Ruby. Install it with gem install solargraph.',
  },
  {
    id: 'swift',
    name: 'Swift',
    ids: { swift: 'swift' },
    onPath: [['sourcekit-lsp']],
    without: 'SourceKit-LSP comes with Swift itself. Install Swift from swift.org.',
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    ids: { kt: 'kotlin', kts: 'kotlin' },
    onPath: [['kotlin-lsp', '--stdio']],
    without: 'The server of JetBrains is still an alpha, so it is not offered. One on your PATH is used.',
  },
  {
    id: 'zig',
    name: 'Zig',
    ids: { zig: 'zig' },
    onPath: [['zls']],
    probe: ['--version'],
    without: 'ZLS must have the version of your Zig. Install the matching one from zigtools.org.',
  },
];

const extOf = (file) => /\.(?<ext>\w+)$/u.exec(file)?.groups.ext.toLowerCase() ?? '';

export const languageOf = (file) =>
  LANGUAGES.find((one) => Object.hasOwn(one.ids, extOf(file))) ??
  LANGUAGES.find((one) => one.names?.test(path.basename(file))) ??
  null;

export function languageIdOf(file) {
  const language = languageOf(file);
  return language ? (language.ids[extOf(file)] ?? Object.values(language.ids)[0]) : 'plaintext';
}
