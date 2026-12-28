import { LEXES } from '../architecture/code-mask.mjs';
import { FIXED, PATH, SAVED_LOGIN, SHELL_NAMED, sqlIn } from './ways-common.mjs';

const GO_PATH = /^(?:[A-Z]+ )?[/*\w.]*\//u;
const EXEC = /"os\/exec"/u;

const WAYS_IN = [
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
  { way: 'message', test: /\b\w*[uU]pgrader\.Upgrade\s*\(|\bwebsocket\.Accept\s*\(/gu },
  { way: 'args', test: /\b(?:flag|pflag|kingpin)\.(?:Parse|MustParse)\s*\(/gu },
  { way: 'args', test: /\bcobra\.Command\s*\{|\bcli\.(?:App|Command)\s*\{/gu },
  { way: 'args', test: /\bos\.Args\b(?!\s*\[\s*0\s*\])/gu },
  {
    way: 'file',
    test: /\bos\.(?:Open|OpenFile|Create|ReadFile|WriteFile)\s*\(|\bioutil\.(?:Read|Write)File\s*\(|\bhttp\.(?:ServeFile|Dir)\s*\(/gu,
    skip: FIXED,
  },
  { way: 'env', test: /\bos\.(?:Getenv|LookupEnv|Environ)\s*\(/gu },
];

const WAYS_OUT = [
  { way: 'out', test: /\bhttp\.(?:Get|Post|PostForm|Head|NewRequest|NewRequestWithContext)\s*\(/gu },
  { way: 'out', test: /\b(?:net|tls)\.(?:Dial\w*\s*\(|Dialer\s*\{)|\bsmtp\.(?:SendMail|Dial)\s*\(/gu },
  { way: 'out', test: /\bgrpc\.(?:Dial|DialContext|NewClient)\s*\(|\b\w+connect\.New\w+Client\s*\(/gu },
  { way: 'out', test: /\bwebsocket\.(?:Dial\s*\(|DefaultDialer\b|Dialer\s*\{)/gu },
  { way: 'out', test: /\bhttputil\.(?:NewSingleHostReverseProxy\s*\(|ReverseProxy\s*\{)/gu },
  { way: 'login', test: /\bhttp\.ProxyFromEnvironment\b|\bkeyring\.(?:Get|Set)\s*\(|\bnetrc\.Parse\w*\s*\(/gu },
  SAVED_LOGIN,
];

const ANSWERS = [
  {
    way: 'sql',
    test: /\.(?:Query|QueryRow|Exec|Raw|Prepare|Get|Select)(?:Context)?\s*\(/gu,
    given: sqlIn('[^]*(?:\\bfmt\\.Sprintf\\s*\\(|["`]\\s*\\+)'),
  },
  { way: 'html', test: /\btemplate\.(?:HTML|HTMLAttr|JS|URL|CSS)\s*\(/gu, needs: /"html\/template"/u, skip: FIXED },
  {
    way: 'path',
    test: /\bos\.(?:Open|OpenFile|Create|ReadFile|WriteFile|Remove|RemoveAll)\s*\(|\bhttp\.ServeFile\s*\(|\b(?:filepath|path)\.Join\s*\(/gu,
    given:
      /\br(?:eq)?\.(?:URL\.(?:Path|Query\s*\()|FormValue|PathValue|PostFormValue|Form|Header)|\bchi\.URLParam\b|\bc\.(?:Param|Query)\s*\(/u,
  },
  { way: 'unpack', test: /\bzip\.(?:OpenReader|NewReader)\s*\(/gu, needs: /"archive\/zip"/u },
  { way: 'unpack', test: /\btar\.NewReader\s*\(/gu, needs: /"archive\/tar"/u },
  { way: 'tls', test: /\bInsecureSkipVerify\s*[:=](?!=|\s*false\b)/gu },
];

const DANGERS = [
  { way: 'shell', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: EXEC, given: SHELL_NAMED },
  { way: 'command', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: EXEC, skip: SHELL_NAMED },
  { way: 'command', test: /\bsyscall\.(?:Exec|ForkExec)\s*\(/gu },
  { way: 'memory', test: /\bunsafe\.(?:Pointer|Slice|String|Add)\b/gu },
  { way: 'load', test: /\bgob\.NewDecoder\s*\(/gu },
];

export const GO = { lex: LEXES.go, rules: [...WAYS_IN, ...WAYS_OUT, ...DANGERS, ...ANSWERS] };
