const STRING = String.raw`'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"`;
const NUMBER = String.raw`\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b`;
const TICK = '`';
const words = (list) => String.raw`\b(?:${list})\b`;

const JS = [
  ['c', String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`],
  ['s', `${STRING}|${TICK}(?:\\\\.|[^${TICK}\\\\])*${TICK}`],
  [
    'k',
    words(
      'import|export|from|default|const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|async|await|try|catch|finally|throw|typeof|instanceof|in|of|void|delete|yield|static|this|super|interface|type|enum|implements|readonly|public|private|protected|as',
    ),
  ],
  ['n', `${NUMBER}|${words('null|undefined|true|false|NaN|Infinity')}`],
  ['f', String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`],
  ['p', String.raw`(?<=\.)[A-Za-z_$][\w$]*`],
];

const CLIKE = [
  ['c', String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`],
  ['s', STRING],
  [
    'k',
    words(
      'package|import|use|mod|pub|fn|func|def|let|mut|var|val|const|static|final|struct|enum|trait|impl|interface|class|extends|implements|type|return|if|else|for|while|loop|do|match|switch|case|default|break|continue|new|try|catch|finally|throw|throws|async|await|defer|go|chan|select|range|map|where|as|in|is|self|this|super|namespace|using|public|private|protected|internal|void|int|long|float|double|bool|boolean|string|char|unsafe|virtual|override|abstract|echo|require|include|end|then|elsif|unless|module|begin|rescue|ensure|yield|nil',
    ),
  ],
  ['n', `${NUMBER}|${words('null|true|false|None|nullptr')}`],
  ['f', String.raw`\b[A-Za-z_]\w*(?=\s*\()`],
  ['p', String.raw`(?<=\.)[A-Za-z_]\w*`],
];

const GRAMMARS = {
  js: JS,
  clike: CLIKE,
  json: [
    ['p', String.raw`"(?:\\.|[^"\\])*"(?=\s*:)`],
    ['s', STRING],
    ['n', `${NUMBER}|${words('true|false|null')}`],
  ],
  css: [
    ['c', String.raw`\/\*[\s\S]*?\*\/`],
    ['s', STRING],
    ['k', String.raw`@[\w-]+`],
    ['v', String.raw`--[\w-]+`],
    ['p', String.raw`[\w-]+(?=\s*:)`],
    ['n', String.raw`#[\da-f]{3,8}\b|\b\d[\d.]*(?:px|rem|em|%|s|ms|deg|vh|vw)?\b`],
    ['f', String.raw`\b[\w-]+(?=\()`],
  ],
  sh: [
    ['c', String.raw`(?<=^|\s)#[^\n]*`],
    ['s', STRING],
    ['v', String.raw`\$\{[^}]*\}|\$[\w@#?*!]+`],
    ['k', words('if|then|else|elif|fi|for|do|done|while|until|case|esac|in|function|export|return|exit')],
    ['f', String.raw`(?<=^[ \t]*|[|;&(][ \t]*|&&[ \t]*)[\w./-]+`],
    ['o', String.raw`(?<=\s)--?[\w-]+`],
    ['n', NUMBER],
  ],
  ps: [
    ['c', String.raw`<#[\s\S]*?#>|#[^\n]*`],
    ['s', `'[^'\\n]*'|"(?:${TICK}.|[^"${TICK}\\n])*"`],
    ['v', String.raw`\$\{[^}]+\}|\$[\w:]+`],
    ['k', words('if|else|elseif|foreach|for|while|function|param|return|try|catch|finally|throw|in|switch')],
    ['f', String.raw`\b[A-Z][a-z]+-[A-Z]\w+\b|(?<=^[ \t]*|[|;(][ \t]*)[a-z][\w.-]*`],
    ['o', String.raw`(?<=\s)-[A-Za-z]\w*`],
    ['n', NUMBER],
  ],
  py: [
    ['c', String.raw`#[^\n]*`],
    ['s', String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|${STRING}`],
    [
      'k',
      words(
        'import|from|as|def|return|if|elif|else|for|while|in|not|and|or|is|class|try|except|finally|raise|with|lambda|pass|break|continue|yield|global|async|await',
      ),
    ],
    ['n', `${NUMBER}|${words('None|True|False')}`],
    ['f', String.raw`\b[A-Za-z_]\w*(?=\s*\()`],
  ],
  html: [
    ['c', String.raw`<!--[\s\S]*?-->`],
    ['s', STRING],
    ['k', String.raw`<\/?[\w-]+|\/?>`],
    ['p', String.raw`\b[\w-]+(?==)`],
  ],
  yaml: [
    ['c', String.raw`#[^\n]*`],
    ['p', String.raw`^[ \t-]*[\w.-]+(?=:)`],
    ['s', STRING],
    ['n', `${NUMBER}|${words('true|false|null')}`],
  ],
  md: [
    ['k', String.raw`^#{1,6}[ \t][^\n]*`],
    ['s', `${TICK}[^${TICK}\\n]+${TICK}`],
    ['p', String.raw`\[[^\]\n]+\]\([^)\n]+\)`],
    ['o', String.raw`^[ \t]*(?:[-*+]|\d+\.)(?=[ \t])`],
  ],
  diff: [
    ['k', String.raw`^@@[^\n]*`],
    ['s', String.raw`^\+[^\n]*`],
    ['n', String.raw`^-[^\n]*`],
  ],
};

const ALIAS = {
  javascript: 'js',
  mjs: 'js',
  cjs: 'js',
  ts: 'js',
  tsx: 'js',
  jsx: 'js',
  typescript: 'js',
  jsonc: 'json',
  jsonl: 'json',
  scss: 'css',
  less: 'css',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  console: 'sh',
  powershell: 'ps',
  pwsh: 'ps',
  ps1: 'ps',
  python: 'py',
  yml: 'yaml',
  toml: 'yaml',
  htm: 'html',
  xml: 'html',
  svg: 'html',
  vue: 'html',
  markdown: 'md',
  patch: 'diff',
  go: 'clike',
  rs: 'clike',
  rust: 'clike',
  java: 'clike',
  kt: 'clike',
  kotlin: 'clike',
  swift: 'clike',
  c: 'clike',
  h: 'clike',
  cpp: 'clike',
  cs: 'clike',
  csharp: 'clike',
  php: 'clike',
  rb: 'clike',
  ruby: 'clike',
  dart: 'clike',
};

const NAMES = {
  js: 'JavaScript',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  typescript: 'TypeScript',
  json: 'JSON',
  css: 'CSS',
  sh: 'Bash',
  ps: 'PowerShell',
  py: 'Python',
  html: 'HTML',
  yaml: 'YAML',
  md: 'Markdown',
  diff: 'Diff',
  go: 'Go',
  rs: 'Rust',
  rust: 'Rust',
  java: 'Java',
  text: 'Text',
};

export function langOf(name = '') {
  const key = String(name).toLowerCase().trim();
  const lang = ALIAS[key] ?? key;
  return Object.hasOwn(GRAMMARS, lang) ? lang : 'text';
}

export function langOfFile(file = '') {
  const base = String(file).replaceAll('\\', '/').split('/').at(-1) ?? '';
  if (/^(?:dockerfile|makefile)$/iu.test(base) || /^\.(?:bashrc|zshrc|profile|env)/u.test(base)) {
    return 'sh';
  }
  return base.includes('.') ? langOf(base.split('.').at(-1)) : 'text';
}

export function langName(name = '') {
  const key = String(name).toLowerCase().trim();
  return NAMES[key] ?? NAMES[ALIAS[key] ?? key] ?? (key ? key.toUpperCase() : NAMES.text);
}

const compiled = new Map();

function matcher(lang) {
  if (!compiled.has(lang)) {
    const source = GRAMMARS[lang].map(([type, rule]) => `(?<${type}>${rule})`).join('|');
    compiled.set(lang, new RegExp(source, 'gmu'));
  }
  return compiled.get(lang);
}

const HL_MAX = 200_000;

export function tokens(code, lang) {
  const text = String(code ?? '');
  if (!Object.hasOwn(GRAMMARS, lang) || text.length > HL_MAX) {
    return text ? [{ type: null, text }] : [];
  }
  const out = [];
  let end = 0;
  for (const match of text.matchAll(matcher(lang))) {
    if (match[0] === '') {
      continue;
    }
    if (match.index > end) {
      out.push({ type: null, text: text.slice(end, match.index) });
    }
    const type = Object.keys(match.groups).find((key) => match.groups[key] !== undefined);
    out.push({ type, text: match[0] });
    end = match.index + match[0].length;
  }
  if (end < text.length) {
    out.push({ type: null, text: text.slice(end) });
  }
  return out;
}

export function lines(code, lang) {
  const rows = [[]];
  for (const part of tokens(code, lang)) {
    const pieces = part.text.split('\n');
    for (const [at, piece] of pieces.entries()) {
      if (at > 0) {
        rows.push([]);
      }
      if (piece !== '') {
        rows.at(-1).push({ type: part.type, text: piece.replace(/\r$/u, '') });
      }
    }
  }
  return rows;
}
