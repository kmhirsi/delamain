import { LEXES } from '../architecture/code-mask.mjs';
import { PATH, SAVED_LOGIN, sqlIn } from './ways-common.mjs';

const ROUTERS =
  /['"](?:express|fastify|hono|koa-router|@koa\/router|polka|restify|@tinyhttp\/app|connect|router|h3|itty-router|elysia|find-my-way)['"]/u;
const HANDLER = /^[^{}]{0,200}?,\s*(?:async\s*)?(?:function\s*\w*\s*)?\(?\s*_?(?:req|request|ctx)\b\s*[,):=]/u;
const DEFINED = /\bfunction\s*$/u;

const LIVE = /['"](?:socket\.io|ws)['"]/u;
const LIVE_CLIENT = /['"]socket\.io-client['"]/u;
const OWN_EVENT =
  /^(?!(?:message|error|close|connect|connection|connect_error|data|end|timeout|drain|lookup|ready|open|listening|disconnect|disconnecting|secureConnect|ping|pong|upgrade|request|response|finish|abort|unexpected-response)['"`])/u;

const COMMAND_LINE = /['"](?:commander|yargs(?:\/yargs)?|cac|meow|sade)['"]/u;
const FIXED_FILE =
  /^\s*(?:(?:'[^']*'|"[^"]*"|`[^`$]*`)|(?:fileURLToPath\(\s*)?new\s+URL\(\s*['"][^'"]*['"]\s*,\s*import\.meta\.url\s*\)\s*\)?|(?:path\.)?(?:join|resolve)\(\s*(?:__dirname|import\.meta\.dirname)(?:\s*,\s*(?:'[^']*'|"[^"]*"))*\s*\))\s*(?:,|$)/u;

const CHILD = /['"](?:node:)?child_process['"]/u;
const SHELL_ON = /\bshell:(?!\s*(?:false|undefined|null)\b)/u;
const RUNS = /child_process['"]|(?<![.\w$])(?:spawn|exec|execFile|sh)(?:Sync)?\s*\(/u;
const importsOf = (names) =>
  new RegExp(
    String.raw`\{[^{}]*\b(?:${names})\b[^{}]*\}\s*(?:from|=\s*(?:await\s+import|require)\s*\()\s*['"](?:node:)?child_process['"]`,
    'u',
  );
const runs = (name) => ({
  way: 'command',
  test: new RegExp(String.raw`(?<![.\w$])${name}\s*\(`, 'gu'),
  needs: importsOf(name),
  skip: SHELL_ON,
  after: DEFINED,
});

const WAYS_IN = [
  {
    way: 'port',
    test: /\bcreate(?:Secure|Http2|SecureHttp2)?Server\s*\(|\b(?:Bun|Deno)\.serve\s*\(/gu,
    after: DEFINED,
    call: true,
  },
  { way: 'port', test: /\bnew\s+(?:WebSocketServer|WebSocket\.Server)\s*\(/gu },
  { way: 'port', test: /\bnew\s+(?:\w+\.)?Server\s*\(/gu, needs: /['"]socket\.io['"]/u },
  { way: 'port', test: /\.listen\s*\(/gu, needs: ROUTERS },
  { way: 'port', test: /\b(?:app|\w*[sS]erver)\.listen\s*\(/gu },
  {
    way: 'route',
    test: /(?<!\b(?:axios|got|ky|client|http|api|request|agent))\.(?:get|post|put|patch|delete|all|route)\s*\(\s*['"`]/gu,
    needs: ROUTERS,
    next: PATH,
  },
  { way: 'route', test: /\.(?:get|post|put|patch|delete|all)\s*\(/gu, given: HANDLER },
  { way: 'route', test: /\b(?:app|router|server)\.use\s*\(\s*['"`]/gu, needs: ROUTERS, next: PATH },
  { way: 'route', test: /\bexpress\.static\s*\(|(?<![.\w$])(?:serveStatic|sirv)\s*\(/gu },
  { way: 'route', test: /@(?:Get|Post|Put|Patch|Delete|All)\s*\(/gu, needs: /['"]@nestjs\/common['"]/u },
  {
    way: 'route',
    test: /\bexport\s+(?:async\s+)?(?:function|const)\s+(?:GET|POST|PUT|PATCH|DELETE)\b/gu,
    file: /(?:^|\/)(?:route|\+server)\.[cm]?[jt]s$/u,
  },
  {
    way: 'route',
    test: /\bexport\s+(?:async\s+)?(?:function|const)\s+(?:loader|actions?)\b/gu,
    file: /(?:^|\/)(?:routes\/.+|\+page\.server)\.[cm]?[jt]sx?$/u,
  },
  { way: 'route', test: /\bexport\s+default\b/gu, file: /(?:^|\/)pages\/api\/.+\.[jt]sx?$/u },
  {
    way: 'message',
    test: /(?<![\w$])(?:socket|client|conn|connection|io|wss?|nsp|namespace)\.on\s*\(\s*['"`]/gu,
    not: LIVE_CLIENT,
    next: OWN_EVENT,
  },
  {
    way: 'message',
    test: /(?<![\w$])(?:io|wss?)\.on\s*\(\s*['"`]/gu,
    needs: LIVE,
    next: /^(?:connection|message)['"`]/u,
  },
  { way: 'call', test: /^[ \t]*['"]use server['"]/gmu, text: true },
  {
    way: 'call',
    test: /\.(?:query|mutation|subscription)\s*\(\s*(?:async\b|\(|\w+\s*=>)/gu,
    needs: /\b\w*[pP]rocedure\b/u,
  },
  { way: 'call', test: /\bnew\s+ApolloServer\s*\(|(?<![.\w$])(?:createYoga|graphqlHTTP)\s*\(/gu },
  {
    way: 'call',
    test: /@(?:Query|Mutation|Subscription)\s*\(/gu,
    needs: /['"](?:@nestjs\/graphql|type-graphql)['"]/u,
  },
  { way: 'args', test: /(?<![.\w$])parseArgs\s*\(/gu, needs: /['"](?:node:)?util['"]/u },
  { way: 'args', test: /\bnew\s+Command\s*\(|(?<![.\w$])(?:yargs|cac|meow|sade)\s*\(/gu, needs: COMMAND_LINE },
  { way: 'args', test: /\bprocess\.argv\b(?!\s*\[\s*[01]\s*\])|\bDeno\.args\b|\bBun\.argv\b/gu },
  {
    way: 'file',
    test: /(?<![\w$])(?:readFile|writeFile|appendFile)(?:Sync)?\s*\(|\bcreate(?:Read|Write)Stream\s*\(|\.sendFile\s*\(/gu,
    skip: FIXED_FILE,
    after: DEFINED,
    call: true,
  },
  {
    way: 'file',
    test: /\bBun\.file\s*\(|\bDeno\.(?:open|readFile|readTextFile|writeFile|writeTextFile)\s*\(/gu,
    skip: FIXED_FILE,
  },
  { way: 'env', test: /\bprocess\.env\b(?!\.NODE_ENV\b)|\bimport\.meta\.env\b|\b(?:Deno|Bun)\.env\b/gu },
];

const VERBS = '(?:get|post|put|patch|delete|head|options|request|stream)';
const CALLERS = '(?:axios|got|ky|superagent|needle)';
const OWN_PATH = /^\s*['"`]\/(?!\/)/u;

const WAYS_OUT = [
  {
    way: 'out',
    test: /(?<![.\w$])fetch\s*\(|\b(?:window|globalThis)\.fetch\s*\(/gu,
    skip: OWN_PATH,
    after: DEFINED,
    call: true,
  },
  {
    way: 'out',
    test: new RegExp(String.raw`(?<![.\w$])${CALLERS}(?:\.${VERBS})?\s*\(`, 'gu'),
    needs: new RegExp(`['"]${CALLERS}['"]`, 'u'),
    skip: OWN_PATH,
  },
  { way: 'out', test: /(?<![.\w$])(?:request|stream)\s*\(/gu, needs: /['"]undici['"]/u },
  { way: 'out', test: /(?<![.\w$])https?\.(?:get|request)\s*\(|\bhttp2\.connect\s*\(/gu },
  {
    way: 'out',
    test: /(?<![.\w$])(?:net|tls)\.(?:connect|createConnection)\s*\(/gu,
    needs: /['"](?:node:)?(?:net|tls)['"]/u,
  },
  { way: 'out', test: /\bnew\s+(?:WebSocket|EventSource)\s*\(|\bnodemailer\.createTransport\s*\(/gu },
  { way: 'out', test: /(?<![.\w$])io\s*\(/gu, needs: LIVE_CLIENT },
  {
    way: 'login',
    test: /\bkeytar\.\w+\s*\(|(?<![.\w$])(?:getProxyForUrl|netrc)\s*\(|\bnew\s+EnvHttpProxyAgent\s*\(/gu,
    after: DEFINED,
  },
  { way: 'login', test: /\bprocess\.env\.(?:HTTPS?|https?|ALL|all)_(?:PROXY|proxy)\b/gu },
  SAVED_LOGIN,
];

const BUILT_HTML = /^(?!\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*(?:[;,)}\n]|$))/u;

const ANSWERS = [
  {
    way: 'sql',
    test: /\.(?:query|execute|exec|raw|run|all|get|prepare|unsafe|getAll|getRow|getCol|getCell)\s*\(/gu,
    given: sqlIn('\\s*(?:`[^`]*\\$\\{|(?:\'[^\']*\'|"[^"]*"|\\w+)\\s*\\+)'),
  },
  { way: 'sql', test: /\$(?:query|execute)RawUnsafe\s*\(/gu, skip: /^\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*(?:,|$)/u },
  { way: 'html', test: /\bdangerouslySetInnerHTML\b/gu },
  { way: 'html', test: /\.(?:innerHTML|outerHTML)\s*\+?=(?!=)/gu, next: BUILT_HTML },
  { way: 'html', test: /\.insertAdjacentHTML\s*\(/gu, skip: /^[^,]*,\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*,?\s*$/u },
  { way: 'html', test: /\bdocument\.write(?:ln)?\s*\(|\.createContextualFragment\s*\(/gu, skip: FIXED_FILE },
  { way: 'html', test: /(?<=\s)v-html\s*=|\{@html\b/gu, file: /\.(?:vue|svelte)$/iu },
  { way: 'html', test: /\bset:html\s*=/gu, file: /\.astro$/iu },
  {
    way: 'path',
    test: /(?<![\w$])(?:readFile|writeFile|appendFile|unlink|rm|readdir)(?:Sync)?\s*\(|\bcreate(?:Read|Write)Stream\s*\(|\.(?:sendFile|download)\s*\(|\bpath\.(?:join|resolve)\s*\(/gu,
    given: /\b(?:req|request|ctx|c)\.(?:params|query|body|url|path|originalUrl)\b/u,
  },
  { way: 'unpack', test: /\bnew\s+AdmZip\s*\(/gu, given: /\S/u },
  { way: 'unpack', test: /\bunzipper\.\w+(?:\.\w+)?\s*\(|\byauzl\.\w+\s*\(|\b(?:JSZip|zip)\.loadAsync\s*\(/gu },
  { way: 'unpack', test: /(?<![.\w$])tar\.(?:x|extract|t|list)\s*\(/gu, needs: /['"]tar(?:-fs|-stream)?['"]/u },
  {
    way: 'unpack',
    test: /(?<![.\w$])extract\s*\(/gu,
    needs: /['"](?:extract-zip|tar(?:-fs|-stream)?)['"]/u,
    after: DEFINED,
  },
  { way: 'tls', test: /\brejectUnauthorized\s*[:=](?!\s*(?:true|boolean|[\w.]+\.rejectUnauthorized)\b|=)/gu },
  { way: 'tls', test: /\bNODE_TLS_REJECT_UNAUTHORIZED\s*=(?!=)|\bcheckServerIdentity:\s*\(\s*\)\s*=>/gu },
];

const DANGERS = [
  { way: 'shell', test: /\bshell:(?!\s*(?:false|undefined|null)\b)/gu, needs: RUNS },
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
  { way: 'command', test: /(?<![.\w$])execa(?:Sync)?\s*\(/gu, needs: /['"]execa['"]/u, skip: SHELL_ON },
  { way: 'command', test: /\bBun\.spawn(?:Sync)?\s*\(|\bnew\s+Deno\.Command\s*\(/gu },
  { way: 'eval', test: /(?<![.\w$])eval\s*\(|\bnew\s+Function\s*\(/gu },
  { way: 'eval', test: /\bvm\.(?:runIn\w+|compileFunction)\s*\(/gu, needs: /['"](?:node:)?vm['"]/u },
];

export const SCRIPT = { lex: LEXES.script, rules: [...WAYS_IN, ...WAYS_OUT, ...DANGERS, ...ANSWERS] };
