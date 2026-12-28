import { LEXES } from '../architecture/code-mask.mjs';
import { FIXED, SAVED_LOGIN } from './ways-common.mjs';

const SOCKETS = /#\s*include\s*<(?:sys\/socket|netinet\/\w+|winsock2?|arpa\/inet)\.h>/iu;
const HTTPLIB = /#\s*include\s*[<"](?:[\w./]*\/)?httplib\.h[>"]/u;
const DECLARED =
  /(?:#[ \t]*define\b[^\n]*|\b(?!(?:return|else|do|case|throw|co_await|co_return)\b)[A-Za-z_]\w*[\s*&]*[\s*&])$/u;

const WAYS_IN = [
  {
    way: 'port',
    test: /(?<![.>:\w])(?:::)?(?:listen|accept4?|recv|recvfrom|recvmsg)\s*\(/gu,
    needs: SOCKETS,
    after: DECLARED,
  },
  { way: 'port', test: /(?<![.>\w])mg_start2?\s*\(/gu, after: DECLARED },
  { way: 'port', test: /\.\s*(?:listen|bind_to_port|bind_to_any_port)\s*\(\s*"/gu, needs: HTTPLIB },
  {
    way: 'route',
    test: /(?<!\b(?:cli|client|http))(?:\.|->)\s*(?:Get|Post|Put|Patch|Delete|Options)\s*\(\s*R?"/gu,
    needs: HTTPLIB,
    next: /^\(?[/.(]/u,
  },
  {
    way: 'route',
    test: /\bCROW_(?:BP_)?ROUTE\s*\(|(?<![.>\w])mg_set_(?:request|auth)_handler\s*\(/gu,
    after: DECLARED,
  },
  {
    way: 'message',
    test: /\bCROW_WEBSOCKET_ROUTE\s*\(|(?<![.>\w])mg_set_websocket_handler\w*\s*\(/gu,
    after: DECLARED,
  },
  { way: 'args', test: /\bmain\s*\(\s*(?:const\s+)?int\s+\w+\s*,/gu },
  {
    way: 'file',
    test: /(?<![.>\w])(?:fopen|freopen|_wfopen|_wfopen_s|fopen_s)\s*\(/gu,
    skip: FIXED,
    after: DECLARED,
  },
  {
    way: 'file',
    test: /(?<![.>\w])(?:::)?open(?:at)?\s*\(/gu,
    given: /\bO_[A-Z]+\b/u,
    skip: FIXED,
    after: DECLARED,
  },
  { way: 'file', test: /\b[io]?fstream\s+\w+\s*[({]/gu, next: /^\s*(?!["')])/u },
  { way: 'env', test: /(?<![.>\w])(?:secure_)?getenv\s*\(/gu, after: DECLARED },
];

const WAYS_OUT = [
  { way: 'out', test: /(?<![.>:\w])(?:::)?connect\s*\(/gu, needs: SOCKETS, after: DECLARED },
  { way: 'out', test: /(?<![.>\w])(?:curl_easy_perform|curl_multi_perform|SSL_connect)\s*\(/gu, after: DECLARED },
  { way: 'out', test: /(?<![.>\w])(?:WinHttpConnect|InternetOpenUrl[AW]?)\s*\(/gu, after: DECLARED },
  {
    way: 'out',
    test: /(?<![.>\w])mg_(?:connect_client\w*|connect_websocket_client\w*|download)\s*\(/gu,
    after: DECLARED,
  },
  { way: 'out', test: /\bhttplib::(?:SSL)?Client\s+\w+\s*[({]/gu },
  { way: 'login', test: /\bCURLOPT_NETRC\w*/gu, after: DECLARED },
  SAVED_LOGIN,
];

const ANSWERS = [
  {
    way: 'sql',
    test: /(?<![.>\w])(?:sqlite3_exec|mysql_query|mysql_real_query|PQexec|SQLExecDirect[AW]?)\s*\(/gu,
    skip: /^[^,]*,\s*(?:\(\w+[\s*]*\)\s*)?(?:u8|L)?"/u,
    after: DECLARED,
  },
  {
    way: 'path',
    test: /(?<![.>\w])(?:fopen|remove|unlink|opendir)\s*\(|\bstd::[io]?fstream\s+\w+\s*[({]/gu,
    given: /\breq(?:uest)?\.(?:path|matches|get_param_value)\b|(?:->|\.)(?:request_uri|local_uri|query_string)\b/u,
    after: DECLARED,
  },
  {
    way: 'unpack',
    test: /(?<![.>\w])(?:unzOpen\w*|archive_read_open\w*|mz_zip_reader_init\w*|zip_open)\s*\(/gu,
    after: DECLARED,
  },
  { way: 'tls', test: /\bSSL_(?:CTX_)?set_verify\s*\(/gu, given: /\bSSL_VERIFY_NONE\b/u, after: DECLARED },
  { way: 'tls', test: /\bCURLOPT_SSL_VERIFY(?:PEER|HOST)\s*,\s*(?:0L?|false)\b/gu },
  { way: 'tls', test: /\benable_server_certificate_verification\s*\(\s*false\b/gu },
];

const DANGERS = [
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
];

export const C = { lex: LEXES.c, rules: [...WAYS_IN, ...WAYS_OUT, ...DANGERS, ...ANSWERS] };
