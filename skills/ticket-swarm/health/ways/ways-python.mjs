import { LEXES } from '../architecture/code-mask.mjs';
import { SAVED_LOGIN, sqlIn } from './ways-common.mjs';

const ROUTERS = /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*(?:flask|fastapi|starlette|sanic|quart|bottle|litestar)\b/mu;
const SOCKET = /^\s*(?:from|import)\s+(?:[\w.]+\s*,\s*)*socket\b/mu;
const FIXED_FILE = /^\s*(?:[rbu]{0,2}(?:'[^']*'|"[^"]*")|os\.devnull)\s*(?:,|$)/u;
const FIXED_PATH = /['"]\s*\)$/u;
const FILE_MODE = /^\s*(?:(?:mode\s*=\s*)?['"][rwxabt+]+['"]|encoding\s*=)/u;
const SHELL_ON = /\bshell\s*=(?!\s*(?:False\b|None\b|=))/u;

const runs = (name) => ({
  way: 'command',
  test: new RegExp(String.raw`(?<![.\w])(?<!def )(?<!class )${name}\s*\(`, 'gu'),
  needs: new RegExp(String.raw`^\s*from\s+subprocess\s+import\b[^\n]*(?:\([^)]*)?\b${name}\b`, 'mu'),
  skip: SHELL_ON,
});

const WAYS_IN = [
  { way: 'port', test: /(?<!class )(?<!\w)\w*(?:HTTP|TCP|UDP|XMLRPC)Server\s*\(/gu },
  { way: 'port', test: /\.bind\s*\(\s*\(/gu, needs: SOCKET },
  { way: 'port', test: /\.serve_forever\s*\(/gu },
  { way: 'port', test: /\b(?:uvicorn\.run|web\.run_app|asyncio\.start_server|grpc\.server)\s*\(/gu },
  {
    way: 'route',
    test: /^[ \t]*@\w+(?:\.\w+)*\.(?:route|get|post|put|patch|delete|websocket)\s*\(/gmu,
    needs: ROUTERS,
  },
  { way: 'route', test: /(?<![.\w])(?:re_)?path\s*\(\s*r?['"]/gu, needs: /^\s*from\s+django\.urls\s+import\b/mu },
  {
    way: 'route',
    test: /\.add_(?:get|post|put|patch|delete|route|url_rule|api_route|api_websocket_route|static)\s*\(/gu,
  },
  { way: 'route', test: /(?<![.\w])(?:WebSocket)?Route\s*\(\s*r?['"]/gu, needs: /\bstarlette\b/u },
  { way: 'route', test: /\bdef\s+do_(?:GET|POST|PUT|PATCH|DELETE)\s*\(/gu },
  {
    way: 'route',
    test: /^[ \t]*class\s+\w+\s*\([^)]*\b(?:RequestHandler|WebSocketHandler)\b/gmu,
    needs: /\btornado\b/u,
  },
  { way: 'message', test: /^[ \t]*@(?:socketio|sio)\.(?:on\s*\(|event\b)/gmu },
  { way: 'call', test: /^[ \t]*@strawberry\.(?:field|mutation|subscription)\b/gmu },
  { way: 'call', test: /\bdef\s+resolve_\w+\s*\(/gu, needs: /\b(?:graphene|ariadne)\b/u },
  { way: 'args', test: /(?<!class )\b(?:ArgumentParser|OptionParser)\s*\(/gu },
  { way: 'args', test: /\bdef\s+add_arguments\s*\(/gu, needs: /\bBaseCommand\b/u },
  {
    way: 'args',
    test: /^[ \t]*@(?:\w+\.)*(?:command|group)\s*\(|\btyper\.run\s*\(/gmu,
    needs: /\b(?:click|typer)\b/u,
  },
  { way: 'args', test: /\bfire\.Fire\s*\(|(?<![.\w])docopt\s*\(/gu },
  { way: 'args', test: /\bsys\.argv\b(?!\s*\[\s*0\s*\])/gu },
  {
    way: 'file',
    test: /(?<![.\w])(?<!def )(?:open|send_file|send_from_directory|FileResponse)\s*\(/gu,
    skip: FIXED_FILE,
  },
  { way: 'file', test: /\.(?:read|write)_(?:text|bytes)\s*\(/gu, unless: FIXED_PATH },
  { way: 'file', test: /\.open\s*\(/gu, given: FILE_MODE, unless: FIXED_PATH },
  { way: 'file', test: /\bwith\s[^\n:]*?\.open\s*\(/gu, given: /^\s*$/u, unless: FIXED_PATH },
  { way: 'env', test: /\bos\.environb?\b|\bos\.getenv\s*\(|(?<![.\w])(?:getenv\s*\(|environ\b(?=\s*[[.]))/gu },
];

const COMPARED = /(?:[!=]=|\bin|\bis|\bnot)\s*[({[]?\s*(?:\w+\.)*$|\bimport\b[^\n]*$/u;
const VERBS = '(?:get|post|put|patch|delete|head|options|request|stream|ws_connect)';
const CLIENTS =
  /^\s*(?:from\s+(?:\.\s+import\s+(?:[\w, ]*\b)?sessions\b|(?:requests|httpx|aiohttp|urllib3)\b)|import\s+(?:[\w.]+\s*,\s*)*(?:requests|httpx|aiohttp|urllib3)\b)/mu;
const NO_KEY = /^\s*(?:f?['"][^'"]*\/|[^'"\s)])/u;
const WRITES = /,\s*(?:mode\s*=\s*)?['"][wxa]/u;

const WAYS_OUT = [
  { way: 'out', test: new RegExp(String.raw`(?<![.\w])(?:requests|httpx)\.${VERBS}\s*\(`, 'gu'), needs: CLIENTS },
  {
    way: 'out',
    test: new RegExp(String.raw`(?<![.\w])(?:self\.)?_?session\.${VERBS}\s*\(`, 'gu'),
    needs: CLIENTS,
    next: NO_KEY,
  },
  { way: 'out', test: /\b(?:httpx\.(?:Async)?Client|aiohttp\.ClientSession|requests\.[sS]ession)\s*\(/gu },
  { way: 'out', test: /(?<!def )\b(?:urlopen|urlretrieve)\s*\(/gu },
  {
    way: 'out',
    test: /(?<!class )(?<!def )\b(?:PoolManager|ProxyManager|SOCKSProxyManager|proxy_from_url|HTTPAdapter|HTTPS?Connection(?:Pool)?)\s*\(/gu,
  },
  { way: 'out', test: /\bpycurl\.Curl\s*\(|\bsocket\.create_connection\s*\(|\basyncio\.open_connection\s*\(/gu },
  { way: 'out', test: /\.connect\s*\(\s*\(/gu, needs: SOCKET },
  {
    way: 'out',
    test: /\b(?:smtplib\.(?:SMTP|LMTP)(?:_SSL)?|ftplib\.FTP(?:_TLS)?|paramiko\.SSHClient|websockets\.connect|boto3\.(?:client|resource))\s*\(/gu,
  },
  { way: 'login', test: /(?<!def )\b(?:netrc|get_netrc_auth)\s*\(|\bkeyring\.\w+\s*\(/gu },
  { way: 'login', test: /(?<!def )\bgetproxies\w*\s*\(|\btrust_env\b(?!\s*:)/gu },
  SAVED_LOGIN,
];

const REQUEST = /\brequest\.(?:args|form|json|files|GET|POST|values|path|query_params|path_params|match_info)\b/u;
const BUILT_SQL = sqlIn(
  String.raw`\s*(?:r?f(?:"""|'''|["'])[^]*\{|(?:"""[^]*?"""|'''[^]*?'''|"[^"]*"|'[^']*'|\w+)\s*(?:%|\+|\.format\b))`,
);

const ANSWERS = [
  {
    way: 'sql',
    test: /\.(?:execute|executemany|executescript|raw|extra)\s*\(|(?<![.\w])text\s*\(/gu,
    given: BUILT_SQL,
  },
  {
    way: 'html',
    test: /(?<!def )\bmark_safe\s*\(|(?<![.\w])(?:Markup|SafeString)\s*\(/gu,
    given: /\S/u,
    skip: FIXED_FILE,
  },
  { way: 'html', test: /\bautoescape\s*=\s*False\b/gu },
  {
    way: 'path',
    test: /(?<![.\w])(?<!def )(?:open|send_file|FileResponse|Path)\s*\(|\bos\.(?:path\.join|remove|listdir)\s*\(/gu,
    given: REQUEST,
  },
  { way: 'unpack', test: /(?<!class )\bZipFile\s*\(|\btarfile\.open\s*\(/gu, skip: WRITES },
  { way: 'unpack', test: /\.extractall\s*\(|\bunpack_archive\s*\(/gu },
  { way: 'tls', test: /\bverify\s*=\s*False\b/gu, needs: /\b(?:requests|httpx|aiohttp|urllib3|session)\b/u },
  { way: 'tls', test: /\bssl\s*=\s*False\b/gu, needs: /\baiohttp\b/u },
  { way: 'tls', test: /\bCERT_NONE\b/gu, after: COMPARED },
  { way: 'tls', test: /['"]CERT_NONE['"]/gu, text: true, after: COMPARED },
  { way: 'tls', test: /\b_create_unverified_context\s*\(|\bcheck_hostname\s*=\s*False\b/gu },
];

const DANGERS = [
  { way: 'shell', test: /\bshell\s*=(?!\s*(?:False\b|None\b|=))/gu, needs: /\bsubprocess\b/u },
  { way: 'shell', test: /\bos\.(?:system|popen)\s*\(/gu },
  { way: 'shell', test: /\bsubprocess\.get(?:status)?output\s*\(|\bcreate_subprocess_shell\s*\(/gu },
  {
    way: 'command',
    test: /\bsubprocess\.(?:run|call|check_call|check_output|Popen)\s*\(|\bcreate_subprocess_exec\s*\(/gu,
    skip: SHELL_ON,
  },
  ...['run', 'call', 'check_call', 'check_output', 'Popen'].map(runs),
  { way: 'command', test: /\bos\.(?:exec[lv]p?e?|spawn[lv]p?e?|posix_spawnp?|startfile)\s*\(/gu },
  { way: 'eval', test: /(?<![.\w])(?<!def )(?:eval|exec)\s*\(/gu },
  { way: 'load', test: /\b(?:c?pickle|dill|marshal)\.loads?\s*\(/giu },
  { way: 'load', test: /\byaml\.(?:unsafe_load(?:_all)?\s*\(|load(?:_all)?\s*\((?![^)]*\bC?Safe))/gu },
];

export const PYTHON = { lex: LEXES.python, rules: [...WAYS_IN, ...WAYS_OUT, ...DANGERS, ...ANSWERS] };
