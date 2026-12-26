import { keyOf } from './store.mjs';

const SEP = String.raw`(?:\\+|\/+|%5C|%2F)`;
const START = String.raw`(?:(?<=\\[nrtbf])|(?<![\w.%+-])(?!(?<=\\)[nrtbf]))`;
const USER = 'demo';
const ACCOUNT = 'example';
const MACHINE = 'desk';
const TAILNET = 'tail00000';
const TOKEN = 'TOKEN';
const SAFE_MAIL = /^(?:TOKEN@.+|git@(?:github|gitlab)\.com|noreply@anthropic\.com|.+@example\.(?:com|org|net))$/iu;
const NO_SESSION = '00000000-0000-4000-8000-000000000000';
const OF_THE_OWNER = {
  planUsage: () => [],
  rateLimit: () => null,
  claudeSession: () => NO_SESSION,
  usage: (value) => (Array.isArray(value) ? [] : value),
};
const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1?\d?\d)`;

const always = (word) => () => word;
const after = (word) => (_all, before) => `${before}${word}`;

const ipRule = (kind, head, octets, put) => ({
  kind,
  pattern: new RegExp(String.raw`(?<![\d.])${head}(?:\.${OCTET}){${octets}}(?!\d|\.\d)`, 'gu'),
  put: always(put),
});

const RULES = [
  { kind: 'token', pattern: /(\w:\/\/[^\s/:@"']+:)(?!TOKEN@)[^\s/:@"']+(?=@)/gu, put: after(TOKEN) },
  {
    kind: 'home folder',
    pattern: new RegExp(
      String.raw`((?:(?<![A-Za-z])[A-Za-z](?::|%3A)|(?<![\w.])\/[a-z]|(?<![\w.%\/-]))${SEP}Users${SEP})[^\\\/"'\x60\s<>|:*?%&,;)\]}]+`,
      'giu',
    ),
    put: after(USER),
  },
  {
    kind: 'home folder',
    pattern: new RegExp(
      String.raw`((?<![\w.%\/~-])(?:\/|%2F)home(?:\/|%2F))[a-z_][\w-]*(?=[\/"'\x60\s<>:,;)\]}]|%2F|$)`,
      'giu',
    ),
    put: after(USER),
  },
  { kind: 'home folder', pattern: /(\b[A-Z]--Users-)[A-Za-z0-9]+/gu, put: after(USER) },
  {
    kind: 'tailnet name',
    pattern: /(?:[\w-]+\.)+ts\.net(?![\w-])/giu,
    put: always(`${MACHINE}.${TAILNET}.ts.net`),
  },
  { kind: 'tailnet name', pattern: /(?<![A-Za-z0-9])tail[0-9a-f]{5,}(?![A-Za-z0-9])/gu, put: always(TAILNET) },
  {
    kind: 'e-mail address',
    pattern: new RegExp(`${START}${String.raw`[\w.%+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}(?![\w-])`}`, 'gu'),
    put: (all) => (SAFE_MAIL.test(all) ? all : `${USER}@example.com`),
  },
  ipRule('Tailscale IP', String.raw`100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])`, 2, '100.64.0.1'),
  ipRule('local IP', '10', 3, '10.0.0.1'),
  ipRule('local IP', String.raw`(?:192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254)`, 2, '10.0.0.1'),
  { kind: 'Tailscale IP', pattern: /fd7a:115c:a1e0(?::{1,2}[0-9a-f]{1,4})*/giu, put: always('fd7a:115c:a1e0::1') },
  { kind: 'local IP', pattern: /(?<![\w:])fe80(?::{1,2}[0-9a-f]{1,4})+/giu, put: always('fe80::1') },
  {
    kind: 'token',
    pattern:
      /(?<![A-Za-z0-9])(?:gh[opusr]_[A-Za-z0-9]{16,}|github_pat_\w{16,}|glpat-[\w-]{16,}|sk-ant-[\w-]{8,}|sk-(?:proj-)?(?=[\w-]*\d)[\w-]{24,}|xox[abeoprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|ya29\.[\w-]{20,}|tskey-[\w-]{8,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})/gu,
    put: always(TOKEN),
  },
  { kind: 'token', pattern: /\b(Bearer\s+)(?!TOKEN\b)[\w.~+/-]{16,}=*/gu, put: after(TOKEN) },
  {
    kind: 'token',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu,
    put: always(TOKEN),
  },
];

const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);

function nameRule(kind, name, put) {
  const body = escaped(name);
  const whole = name.length < 6 ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
  return { kind, pattern: new RegExp(whole, 'giu'), put: always(put) };
}

function homeRule(home) {
  const parts = home.split(/[\\/]+/u).filter(Boolean);
  const [first, ...rest] = parts.map(escaped);
  const drive = /^[A-Za-z]:$/u.test(parts[0]) ? `(?:${parts[0][0]}(?::|%3A)|\\/${parts[0][0]})` : `${SEP}${first}`;
  const clean = `/${USER}-home`;
  return {
    kind: 'home folder',
    pattern: new RegExp(`${[drive, ...rest].join(SEP)}(?![\\w-])`, 'giu'),
    put: always(clean),
  };
}

export function rulesFor({ home = null, users = [], accounts = [], machines = [], words = [] } = {}) {
  const names = [
    ...users.map((name) => ['user name', name, USER]),
    ...accounts.map((name) => ['account name', name, ACCOUNT]),
    ...machines.map((name) => ['machine name', name, MACHINE]),
    ...words.map((name) => ['private word', name, 'private']),
  ]
    .filter(([, name, put]) => name && name.toLowerCase() !== put)
    .toSorted((a, b) => b[1].length - a[1].length);
  const known = home && !/^(?:[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]/iu.test(home);
  return [...(known ? [homeRule(home)] : []), ...names.map((one) => nameRule(...one)), ...RULES];
}

export const scrubText = (text, rules) => rules.reduce((kept, { pattern, put }) => kept.replaceAll(pattern, put), text);

export function findPrivate(text, rules) {
  const found = [];
  for (const { kind, pattern, put } of rules) {
    for (const match of text.matchAll(pattern)) {
      if (put(...match) !== match[0]) {
        found.push({ kind, text: match[0] });
      }
    }
  }
  return found;
}

function nested(text) {
  if (!/^\s*[[{]/u.test(text)) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function fieldOf(key, value, rules) {
  const kept = value !== null && Object.hasOwn(OF_THE_OWNER, key) ? OF_THE_OWNER[key](value) : value;
  return kept === value ? scrubValue(value, rules) : kept;
}

export function scrubValue(value, rules) {
  if (typeof value === 'string') {
    const inner = nested(value);
    if (inner !== undefined) {
      const clean = JSON.stringify(scrubValue(inner, rules));
      return clean === JSON.stringify(inner) ? value : clean;
    }
    return scrubText(value, rules);
  }
  if (Array.isArray(value)) {
    return value.map((one) => scrubValue(one, rules));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [scrubText(key, rules), fieldOf(key, one, rules)]),
    );
  }
  return value;
}

export function scrubUrl(url, rules) {
  const at = new URL(url, 'http://tape');
  const segments = at.pathname.split('/').map((segment) => {
    const plain = decodeURIComponent(segment);
    const clean = scrubText(plain, rules);
    return clean === plain ? segment : encodeURIComponent(clean);
  });
  const query = new URLSearchParams(
    [...at.searchParams].map(([name, value]) => [name, scrubValue(value, rules)]),
  ).toString();
  return keyOf(`${segments.join('/')}${query ? `?${query}` : ''}`);
}

export const isText = (type) => /^(?:text\/|image\/svg)|json|javascript|xml/u.test(type ?? '');

export function scrubBytes(bytes, type, rules) {
  if (!isText(type)) {
    return bytes;
  }
  const text = bytes.toString('utf8');
  const value = nested(text);
  return Buffer.from(value === undefined ? scrubText(text, rules) : JSON.stringify(scrubValue(value, rules)));
}
