import { LEXES } from './architecture/code-mask.mjs';
import { C } from './ways/ways-c.mjs';
import { GO } from './ways/ways-go.mjs';
import { PAGE_RULES } from './ways/ways-page.mjs';
import { PYTHON } from './ways/ways-python.mjs';
import { RUST } from './ways/ways-rust.mjs';
import { SCRIPT } from './ways/ways-script.mjs';

export const WAYS = {
  port: { side: 'in', name: 'Opens a port' },
  route: { side: 'in', name: 'Answers requests' },
  message: { side: 'in', name: 'Answers messages' },
  call: { side: 'in', name: 'Offers a service call' },
  args: { side: 'in', name: 'Takes arguments', once: true },
  file: { side: 'in', name: 'Opens files' },
  env: { side: 'in', name: 'Reads settings', quiet: true },
  out: { side: 'out', name: 'Calls other servers' },
  login: { side: 'out', name: 'Uses saved logins', once: true },
  shell: { side: 'danger', name: 'Runs shell commands' },
  command: { side: 'danger', name: 'Runs other programs' },
  eval: { side: 'danger', name: 'Runs text as code' },
  load: { side: 'danger', name: 'Unpacks data into objects' },
  sql: { side: 'danger', name: 'Builds a query from text' },
  html: { side: 'danger', name: 'Puts text in the page as HTML' },
  path: { side: 'danger', name: 'Takes a file path from a request' },
  unpack: { side: 'danger', name: 'Opens archives' },
  tls: { side: 'danger', name: 'Skips the certificate check' },
  memory: { side: 'danger', name: 'Unchecked memory' },
  format: { side: 'danger', name: 'Format taken from a variable' },
};

const PROTO = { lex: LEXES.proto, rules: [{ way: 'call', test: /\brpc\s+\w+\s*\(/gu }] };

export const PACK_WAYS = {
  typescript: { ...SCRIPT, files: /\.(?:[cm]?ts|tsx)$/iu },
  javascript: { ...SCRIPT, files: /\.(?:[cm]?js|jsx|vue|svelte|astro)$/iu },
  python: { ...PYTHON, files: /\.py$/iu },
  go: { ...GO, files: /\.go$/iu },
  rust: { ...RUST, files: /\.rs$/iu },
  cpp: { ...C, files: /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/iu },
  protobuf: { ...PROTO, files: /\.proto$/iu },
};

export const TEMPLATES = {
  lex: LEXES.page,
  files: /\.(?:html?|jinja2?|j2|twig|njk|ejs|hbs|mustache)$/iu,
  rules: PAGE_RULES,
};

export const BUILD_FILES = [
  /^\.github\/(?:workflows|actions)\/.+\.ya?ml$/u,
  /^(?:\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|Jenkinsfile|\.travis\.yml|bitbucket-pipelines\.yml)$/u,
  /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.(?:jsonc?|lock))$/u,
  /(?:^|\/)(?:pyproject\.toml|setup\.(?:py|cfg)|requirements[\w.-]*\.txt|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock)$/u,
  /(?:^|\/)(?:go\.(?:mod|sum)|Cargo\.(?:toml|lock))$/u,
  /(?:^|\/)(?:CMakeLists\.txt|Makefile|vcpkg\.json|conanfile\.(?:py|txt)|meson\.build|buf\.(?:gen\.|work\.)?yaml|buf\.lock)$/u,
  /(?:^|\/)(?:Dockerfile[\w.-]*|(?:docker-)?compose[\w.-]*\.ya?ml)$/u,
];
