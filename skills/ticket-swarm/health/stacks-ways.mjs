import { LEXES } from './architecture/code-mask.mjs';

export const WAYS = {
  port: { side: 'in', name: 'Opens a port' },
  route: { side: 'in', name: 'Answers requests' },
  call: { side: 'in', name: 'Offers a service call' },
  args: { side: 'in', name: 'Takes arguments' },
  file: { side: 'in', name: 'Reads files' },
  command: { side: 'danger', name: 'Runs commands' },
  eval: { side: 'danger', name: 'Runs text as code' },
  load: { side: 'danger', name: 'Unpacks data into objects' },
  memory: { side: 'danger', name: 'Unchecked memory' },
  format: { side: 'danger', name: 'Format taken from a variable' },
};

const PATH = /^[/*]/u;
const GO_PATH = /^(?:[A-Z]+ )?[/*\w.]*\//u;

const SCRIPT_ROUTES = /['"](?:express|fastify|hono|koa-router|@koa\/router|polka|restify)['"]/u;
const SCRIPT_EXEC =
  /\{[^{}]*\bexec(?:Sync)?\b[^{}]*\}\s*(?:from|=\s*(?:await\s+import|require)\s*\()\s*['"](?:node:)?child_process['"]/u;
const SCRIPT_RUNS = /child_process['"]|(?<![.\w$])(?:spawn|exec|execFile|sh)(?:Sync)?\s*\(/u;
const CHILD = /['"](?:node:)?child_process['"]/u;

const SCRIPT = {
  lex: LEXES.script,
  rules: [
    { way: 'port', test: /\bcreate(?:Secure|Http2|SecureHttp2)?Server\s*\(|\b(?:Bun|Deno)\.serve\s*\(/gu },
    { way: 'port', test: /\bnew\s+(?:WebSocketServer|WebSocket\.Server)\s*\(/gu },
    { way: 'port', test: /\.listen\s*\(/gu, needs: SCRIPT_ROUTES },
    { way: 'route', test: /\.(?:get|post|put|patch|delete|all)\s*\(\s*['"`]/gu, needs: SCRIPT_ROUTES, next: PATH },
    { way: 'route', test: /@(?:Get|Post|Put|Patch|Delete|All)\s*\(/gu, needs: /['"]@nestjs\/common['"]/u },
    {
      way: 'route',
      test: /\bexport\s+(?:async\s+)?(?:function|const)\s+(?:GET|POST|PUT|PATCH|DELETE)\b/gu,
      file: /(?:^|\/)(?:route|\+server)\.[cm]?[jt]s$/u,
    },
    { way: 'route', test: /\bexport\s+default\b/gu, file: /(?:^|\/)pages\/api\/.+\.[jt]sx?$/u },
    { way: 'command', test: /\bshell:\s*true\b/gu, needs: SCRIPT_RUNS },
    { way: 'command', test: /(?<![.\w$])exec(?:Sync)?\s*\(/gu, needs: SCRIPT_EXEC },
    { way: 'command', test: /\b(?:child_process|childProcess|cp)\.exec(?:Sync)?\s*\(/gu, needs: CHILD },
    { way: 'eval', test: /(?<![.\w$])eval\s*\(|\bnew\s+Function\s*\(/gu },
    { way: 'eval', test: /\bvm\.(?:runIn\w+|compileFunction)\s*\(/gu, needs: /['"](?:node:)?vm['"]/u },
  ],
};

const PYTHON_ROUTES =
  /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*(?:flask|fastapi|starlette|sanic|quart|bottle|litestar)\b/mu;

const PYTHON = {
  lex: LEXES.python,
  rules: [
    { way: 'port', test: /(?<!class )(?<!\w)\w*(?:HTTP|TCP|UDP|XMLRPC)Server\s*\(/gu },
    { way: 'port', test: /\.bind\s*\(\s*\(/gu, needs: /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*socket\b/mu },
    { way: 'port', test: /\b(?:uvicorn\.run|web\.run_app|asyncio\.start_server|grpc\.server)\s*\(/gu },
    {
      way: 'route',
      test: /^[ \t]*@\w+(?:\.\w+)*\.(?:route|get|post|put|patch|delete|websocket)\s*\(/gmu,
      needs: PYTHON_ROUTES,
    },
    { way: 'route', test: /(?<![.\w])(?:re_)?path\s*\(\s*r?['"]/gu, needs: /^\s*from\s+django\.urls\s+import\b/mu },
    { way: 'command', test: /\bshell\s*=\s*True\b/gu },
    { way: 'command', test: /\bos\.(?:system|popen)\s*\(/gu },
    { way: 'eval', test: /(?<![.\w])(?<!def )(?:eval|exec)\s*\(/gu },
    { way: 'load', test: /\b(?:c?pickle|dill|marshal)\.loads?\s*\(/giu },
    { way: 'load', test: /\byaml\.(?:unsafe_load(?:_all)?\s*\(|load(?:_all)?\s*\((?![^)]*\bC?Safe))/gu },
  ],
};

const GO = {
  lex: LEXES.go,
  rules: [
    { way: 'port', test: /\bhttp\.ListenAndServe(?:TLS)?\s*\(|\.ListenAndServe(?:TLS)?\s*\(/gu },
    { way: 'port', test: /\b(?:net|tls)\.Listen(?:Packet|TCP|UDP)?\s*\(|\bgrpc\.NewServer\s*\(/gu },
    { way: 'route', test: /\.Handle(?:Func)?\s*\(\s*["`]/gu, next: GO_PATH },
    {
      way: 'route',
      test: /\.(?:GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*["`]/gu,
      needs: /"github\.com\/(?:gin-gonic\/gin|labstack\/echo|go-chi\/chi|gofiber\/fiber)[^"]*"/u,
      next: PATH,
    },
    { way: 'command', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: /"os\/exec"/u },
    { way: 'memory', test: /\bunsafe\.(?:Pointer|Slice|String|Add)\b/gu },
    { way: 'load', test: /\bgob\.NewDecoder\s*\(/gu },
  ],
};

const RUST_COMMAND = /\bprocess::(?:Command\b|\{[^}]*\bCommand\b)/u;

const RUST = {
  lex: LEXES.rust,
  drop: /#\s*\[\s*cfg\s*\(\s*(?:all\s*\(\s*)?test\b[^\]]*\]\s*(?:pub\s+)?mod\s+\w+\s*\{/gu,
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
    { way: 'command', test: /\bCommand::new\s*\(/gu, needs: RUST_COMMAND },
    { way: 'memory', test: /\bunsafe\s*(?:\{|fn\b|impl\b|extern\b)/gu },
  ],
};

const SOCKETS = /#\s*include\s*<(?:sys\/socket|netinet\/\w+|winsock2?|arpa\/inet)\.h>/iu;

const C = {
  lex: LEXES.c,
  rules: [
    { way: 'port', test: /(?<![.>:\w])(?:::)?(?:listen|accept4?|recv|recvfrom|recvmsg)\s*\(/gu, needs: SOCKETS },
    { way: 'args', test: /\bmain\s*\(\s*(?:const\s+)?int\s+\w+\s*,/gu },
    { way: 'file', test: /(?<![.>\w])(?:fopen|freopen)\s*\(|\bifstream\b/gu },
    { way: 'command', test: /(?<![.>\w])(?:system|popen|_popen|exec[lv]p?e?)\s*\(/gu },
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
