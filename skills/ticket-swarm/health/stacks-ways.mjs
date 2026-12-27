import { LEXES } from './architecture/code-mask.mjs';

export const WAYS = {
  port: { side: 'in', name: 'Opens a port' },
  route: { side: 'in', name: 'Answers requests' },
  call: { side: 'in', name: 'Offers a service call' },
  args: { side: 'in', name: 'Takes arguments' },
  file: { side: 'in', name: 'Reads files' },
  shell: { side: 'danger', name: 'Runs shell commands' },
  command: { side: 'danger', name: 'Runs other programs' },
  eval: { side: 'danger', name: 'Runs text as code' },
  load: { side: 'danger', name: 'Unpacks data into objects' },
  memory: { side: 'danger', name: 'Unchecked memory' },
  format: { side: 'danger', name: 'Format taken from a variable' },
};

const PATH = /^[/*]/u;
const GO_PATH = /^(?:[A-Z]+ )?[/*\w.]*\//u;

const SCRIPT_ROUTES =
  /['"](?:express|fastify|hono|koa-router|@koa\/router|polka|restify|@tinyhttp\/app|connect|router|h3|itty-router|elysia|find-my-way)['"]/u;
const HANDLER = /^[^{}]{0,200}?,\s*(?:async\s*)?(?:function\s*\w*\s*)?\(?\s*_?(?:req|request|ctx)\b\s*[,):=]/u;
const importsOf = (names) =>
  new RegExp(
    String.raw`\{[^{}]*\b(?:${names})\b[^{}]*\}\s*(?:from|=\s*(?:await\s+import|require)\s*\()\s*['"](?:node:)?child_process['"]`,
    'u',
  );
const DEFINED = /\bfunction\s*$/u;
const CHILD = /['"](?:node:)?child_process['"]/u;
const SHELL_ON = /\bshell:(?!\s*(?:false|undefined|null)\b)/u;
const SCRIPT_RUNS = /child_process['"]|(?<![.\w$])(?:spawn|exec|execFile|sh)(?:Sync)?\s*\(/u;

const runs = (name) => ({
  way: 'command',
  test: new RegExp(String.raw`(?<![.\w$])${name}\s*\(`, 'gu'),
  needs: importsOf(name),
  skip: SHELL_ON,
  after: DEFINED,
});

const SCRIPT = {
  lex: LEXES.script,
  rules: [
    {
      way: 'port',
      test: /\bcreate(?:Secure|Http2|SecureHttp2)?Server\s*\((?!\s*\)\s*(?::[^;{=()]*)?\{)|\b(?:Bun|Deno)\.serve\s*\(/gu,
      after: DEFINED,
    },
    { way: 'port', test: /\bnew\s+(?:WebSocketServer|WebSocket\.Server)\s*\(/gu },
    { way: 'port', test: /\.listen\s*\(/gu, needs: SCRIPT_ROUTES },
    { way: 'port', test: /\b(?:app|\w*[sS]erver)\.listen\s*\(/gu },
    {
      way: 'route',
      test: /(?<!\b(?:axios|got|ky|client|http|api|request|agent))\.(?:get|post|put|patch|delete|all)\s*\(\s*['"`]/gu,
      needs: SCRIPT_ROUTES,
      next: PATH,
    },
    { way: 'route', test: /\.(?:get|post|put|patch|delete|all)\s*\(/gu, given: HANDLER },
    { way: 'route', test: /@(?:Get|Post|Put|Patch|Delete|All)\s*\(/gu, needs: /['"]@nestjs\/common['"]/u },
    {
      way: 'route',
      test: /\bexport\s+(?:async\s+)?(?:function|const)\s+(?:GET|POST|PUT|PATCH|DELETE)\b/gu,
      file: /(?:^|\/)(?:route|\+server)\.[cm]?[jt]s$/u,
    },
    { way: 'route', test: /\bexport\s+default\b/gu, file: /(?:^|\/)pages\/api\/.+\.[jt]sx?$/u },
    { way: 'shell', test: /\bshell:(?!\s*(?:false|undefined|null)\b)/gu, needs: SCRIPT_RUNS },
    { way: 'shell', test: /(?<![.\w$])exec(?:Sync)?\s*\(/gu, needs: importsOf('exec(?:Sync)?'), after: DEFINED },
    { way: 'shell', test: /\b(?:child_process|childProcess|cp)\.exec(?:Sync)?\s*\(/gu, needs: CHILD },
    { way: 'shell', test: /\bpromisify\s*\(\s*(?:[\w$]+\.)?exec\s*\)/gu, needs: CHILD },
    ...['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork'].map(runs),
    {
      way: 'command',
      test: /\b(?:child_process|childProcess|cp)\.(?:spawn|execFile|fork)(?:Sync)?\s*\(/gu,
      needs: CHILD,
      skip: SHELL_ON,
    },
    { way: 'command', test: /\bpromisify\s*\(\s*(?:[\w$]+\.)?execFile\s*\)/gu, needs: CHILD },
    { way: 'command', test: /(?<![.\w$])(?:execa|execaSync)\s*\(/gu, needs: /['"]execa['"]/u, skip: SHELL_ON },
    { way: 'command', test: /\bBun\.spawn(?:Sync)?\s*\(|\bnew\s+Deno\.Command\s*\(/gu },
    { way: 'eval', test: /(?<![.\w$])eval\s*\(|\bnew\s+Function\s*\(/gu },
    { way: 'eval', test: /\bvm\.(?:runIn\w+|compileFunction)\s*\(/gu, needs: /['"](?:node:)?vm['"]/u },
  ],
};

const PYTHON_ROUTES =
  /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*(?:flask|fastapi|starlette|sanic|quart|bottle|litestar)\b/mu;

const PYTHON_SHELL = /\bshell\s*=(?!\s*(?:False\b|None\b|=))/u;

const PYTHON = {
  lex: LEXES.python,
  rules: [
    { way: 'port', test: /(?<!class )(?<!\w)\w*(?:HTTP|TCP|UDP|XMLRPC)Server\s*\(/gu },
    { way: 'port', test: /\.bind\s*\(\s*\(/gu, needs: /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*socket\b/mu },
    { way: 'port', test: /\.serve_forever\s*\(/gu },
    { way: 'port', test: /\b(?:uvicorn\.run|web\.run_app|asyncio\.start_server|grpc\.server)\s*\(/gu },
    {
      way: 'route',
      test: /^[ \t]*@\w+(?:\.\w+)*\.(?:route|get|post|put|patch|delete|websocket)\s*\(/gmu,
      needs: PYTHON_ROUTES,
    },
    { way: 'route', test: /(?<![.\w])(?:re_)?path\s*\(\s*r?['"]/gu, needs: /^\s*from\s+django\.urls\s+import\b/mu },
    { way: 'shell', test: /\bshell\s*=(?!\s*(?:False\b|None\b|=))/gu, needs: /\bsubprocess\b/u },
    { way: 'shell', test: /\bos\.(?:system|popen)\s*\(/gu },
    { way: 'shell', test: /\bsubprocess\.get(?:status)?output\s*\(|\bcreate_subprocess_shell\s*\(/gu },
    {
      way: 'command',
      test: /\bsubprocess\.(?:run|call|check_call|check_output|Popen)\s*\(|\bcreate_subprocess_exec\s*\(/gu,
      skip: PYTHON_SHELL,
    },
    ...['run', 'call', 'check_call', 'check_output', 'Popen'].map((name) => ({
      way: 'command',
      test: new RegExp(String.raw`(?<![.\w])(?<!def )(?<!class )${name}\s*\(`, 'gu'),
      needs: new RegExp(String.raw`^\s*from\s+subprocess\s+import\b[^\n]*(?:\([^)]*)?\b${name}\b`, 'mu'),
      skip: PYTHON_SHELL,
    })),
    { way: 'command', test: /\bos\.(?:exec[lv]p?e?|spawn[lv]p?e?|posix_spawnp?|startfile)\s*\(/gu },
    { way: 'eval', test: /(?<![.\w])(?<!def )(?:eval|exec)\s*\(/gu },
    { way: 'load', test: /\b(?:c?pickle|dill|marshal)\.loads?\s*\(/giu },
    { way: 'load', test: /\byaml\.(?:unsafe_load(?:_all)?\s*\(|load(?:_all)?\s*\((?![^)]*\bC?Safe))/gu },
  ],
};

const SHELL_NAMED =
  /^[^"'`]*["'`](?:[\w/]*\/)?(?:ba|z|da)?sh["'`]|^[^"'`]*["'`](?:cmd|powershell|pwsh)(?:\.exe)?["'`]/u;

const GO = {
  lex: LEXES.go,
  rules: [
    { way: 'port', test: /\bhttp\.ListenAndServe(?:TLS)?\s*\(|\.ListenAndServe(?:TLS)?\s*\(/gu },
    { way: 'port', test: /\b(?:net|tls|icmp)\.Listen(?:Packet|TCP|UDP)?\s*\(|\bgrpc\.NewServer\s*\(/gu },
    { way: 'route', test: /\.Handle(?:Func)?\s*\(\s*["`]/gu, next: GO_PATH },
    { way: 'route', test: /\.HandleFunc\s*\(\s*(?!["`])/gu },
    { way: 'route', test: /\b(?:http|\w*[mM]ux|\w*[rR]outer)\.Handle\s*\(\s*(?!["`])/gu },
    {
      way: 'route',
      test: /\.(?:GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*["`]/gu,
      needs: /"github\.com\/(?:gin-gonic\/gin|labstack\/echo|go-chi\/chi|gofiber\/fiber)[^"]*"/u,
      next: PATH,
    },
    { way: 'shell', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: /"os\/exec"/u, given: SHELL_NAMED },
    { way: 'command', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: /"os\/exec"/u, skip: SHELL_NAMED },
    { way: 'command', test: /\bsyscall\.(?:Exec|ForkExec)\s*\(/gu },
    { way: 'memory', test: /\bunsafe\.(?:Pointer|Slice|String|Add)\b/gu },
    { way: 'load', test: /\bgob\.NewDecoder\s*\(/gu },
  ],
};

const RUST_COMMAND = /\b(?:process|argmax|async_process)::(?:Command\b|\{[^}]*\bCommand\b)/u;
const CLAP_COMMAND = /\bclap::(?:Command\b|\{[^}]*\bCommand\b)/u;

const RUST = {
  lex: LEXES.rust,
  drop: /#\s*\[\s*(?:cfg\s*\(\s*(?:all\s*\(\s*)?test\b|(?:\w+::)*test\b)[^\]]*\]\s*[^;{}]*\{/gu,
  rules: [
    { way: 'port', test: /\b(?:Tcp|Unix)Listener::bind\s*\(|\bUdpSocket::bind\s*\(|\bHttpServer::new\s*\(/gu },
    { way: 'port', test: /\bServer::builder\s*\(/gu, needs: /\btonic\b/u },
    { way: 'route', test: /\.route\s*\(\s*"/gu, needs: /\b(?:axum|actix_web|warp|poem)\b/u },
    {
      way: 'route',
      test: /\bweb::resource\s*\(|\.route\s*\(\s*&?[\w.]+\s*,\s*(?:web::)?(?:get|post|put|patch|delete|any)\s*\(/gu,
      needs: /\b(?:axum|actix_web)\b/u,
    },
    {
      way: 'route',
      test: /#\s*\[\s*(?:get|post|put|patch|delete)\s*\(\s*"/gu,
      needs: /\b(?:actix_web|rocket|poem)\b/u,
    },
    { way: 'shell', test: /\bCommand::new\s*\(/gu, needs: RUST_COMMAND, given: SHELL_NAMED },
    { way: 'command', test: /\bprocess::Command::new\s*\(/gu, skip: SHELL_NAMED },
    {
      way: 'command',
      test: /(?<!::\s*)\bCommand::new\s*\(/gu,
      needs: RUST_COMMAND,
      not: CLAP_COMMAND,
      skip: SHELL_NAMED,
    },
    { way: 'command', test: /\bcmd!\s*\(|\bduct::cmd\s*\(/gu, needs: /\bduct\b/u },
    { way: 'memory', test: /\bunsafe\s*(?:\{|fn\b|impl\b|extern\b)/gu },
  ],
};

const SOCKETS = /#\s*include\s*<(?:sys\/socket|netinet\/\w+|winsock2?|arpa\/inet)\.h>/iu;

const DECLARED =
  /(?:#[ \t]*define\b[^\n]*|\b(?!(?:return|else|do|case|throw|co_await|co_return)\b)[A-Za-z_]\w*[\s*&]*[\s*&])$/u;

const C = {
  lex: LEXES.c,
  rules: [
    {
      way: 'port',
      test: /(?<![.>:\w])(?:::)?(?:listen|accept4?|recv|recvfrom|recvmsg)\s*\(/gu,
      needs: SOCKETS,
      after: DECLARED,
    },
    { way: 'args', test: /\bmain\s*\(\s*(?:const\s+)?int\s+\w+\s*,/gu },
    {
      way: 'file',
      test: /(?<![.>\w])(?:fopen|freopen|_wfopen|_wfopen_s|fopen_s)\s*\(|\bifstream\b/gu,
      after: DECLARED,
    },
    { way: 'shell', test: /(?<![.>\w])(?:system|popen|_w?popen|_wsystem)\s*\(/gu, after: DECLARED },
    {
      way: 'command',
      test: /(?<![.>\w])(?:exec[lv]p?e?|posix_spawnp?|CreateProcess[AW]?|ShellExecute(?:Ex)?[AW]?)\s*\(/gu,
      after: DECLARED,
    },
    {
      way: 'memory',
      test: /(?<![.>\w])(?:strcpy|strcat|sprintf|vsprintf|gets|memcpy|memmove|alloca|strncpy|strncat)\s*\(/gu,
    },
    { way: 'format', test: /(?<![.>\w])v?printf\s*\(\s*(?!\w*")[A-Za-z_][\w.>[\]-]*\s*[,)]/gu },
    { way: 'format', test: /(?<![.>\w])(?:fprintf|syslog)\s*\(\s*\w+\s*,\s*(?!\w*")[a-z_][\w.>[\]-]*\s*[,)]/gu },
  ],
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

export const BUILD_FILES = [
  /^\.github\/(?:workflows|actions)\/.+\.ya?ml$/u,
  /^(?:\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|Jenkinsfile|\.travis\.yml|bitbucket-pipelines\.yml)$/u,
  /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.(?:jsonc?|lock))$/u,
  /(?:^|\/)(?:pyproject\.toml|setup\.(?:py|cfg)|requirements[\w.-]*\.txt|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock)$/u,
  /(?:^|\/)(?:go\.(?:mod|sum)|Cargo\.(?:toml|lock))$/u,
  /(?:^|\/)(?:CMakeLists\.txt|Makefile|vcpkg\.json|conanfile\.(?:py|txt)|meson\.build|buf\.(?:gen\.|work\.)?yaml|buf\.lock)$/u,
  /(?:^|\/)(?:Dockerfile[\w.-]*|(?:docker-)?compose[\w.-]*\.ya?ml)$/u,
];
