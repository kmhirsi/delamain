import { LEXES } from '../architecture/code-mask.mjs';
import { FIXED } from './ways-common.mjs';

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

export const C = { lex: LEXES.c, rules: [...WAYS_IN, ...DANGERS] };
