import { LEXES } from '../architecture/code-mask.mjs';
import { FIXED, PATH, SHELL_NAMED } from './ways-common.mjs';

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

const DANGERS = [
  { way: 'shell', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: EXEC, given: SHELL_NAMED },
  { way: 'command', test: /\bexec\.Command(?:Context)?\s*\(/gu, needs: EXEC, skip: SHELL_NAMED },
  { way: 'command', test: /\bsyscall\.(?:Exec|ForkExec)\s*\(/gu },
  { way: 'memory', test: /\bunsafe\.(?:Pointer|Slice|String|Add)\b/gu },
  { way: 'load', test: /\bgob\.NewDecoder\s*\(/gu },
];

export const GO = { lex: LEXES.go, rules: [...WAYS_IN, ...DANGERS] };
