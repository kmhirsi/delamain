const TESTS = [
  /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\//iu,
  /[._-](?:test|spec|e2e)\.[^/]+$/u,
  /(?:^|\/)test_[^/]+$/u,
  /(?:Tests?|Spec)\.(?:java|kt|cs|swift|scala)$/u,
];
const METHOD = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|WS)$/u;
const LABEL =
  /^(?:route|command|export|exports|function|class|component|endpoint|event|flag|option|element|the|a|an)$/iu;
const RUNNER = /^(?:npx|npm|pnpm|yarn|bun|node|deno|git)$/u;
const FILE_NAME = /^[\w./<>*-]*\.[a-z]\w{1,5}$/u;
const TEMPLATE = /[<>*]/u;
const DEFINES = 'function\\*?|class|const|let|var|type|interface|enum|struct|trait|def|fn|func|record|module|namespace';

const list = (value) => (Array.isArray(value) ? value : []);
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);

export const isTest = (path) => TESTS.some((pattern) => pattern.test(path));

const kebab = (words) => words.map((word) => word.toLowerCase()).join('-');
const pascal = (words) => words.map((word) => word[0].toUpperCase() + word.slice(1)).join('');
const camel = (words) => pascal(words).replace(/^./u, (first) => first.toLowerCase());

function routeOf(path) {
  const fixed = path.split(/\/(?=[:{<[*])/u)[0].replace(/[/.,]+$/u, '');
  if (fixed.length < 2) {
    return null;
  }
  const more = fixed.length < path.replace(/[/.,]+$/u, '').length;
  const end = more ? '(?=/)' : String.raw`(?!/?[\w-])`;
  return {
    sure: true,
    wide: true,
    needles: [fixed],
    levels: [new RegExp(String.raw`(?<![\w./-])${escaped(fixed)}${end}`, 'u')],
    path: (file) => `/${file}`.includes(`${fixed}/`) || `/${file}`.includes(`${fixed}.`),
  };
}

function nameLevels(name) {
  const own = escaped(name);
  return [
    new RegExp(
      [
        String.raw`\b(?:${DEFINES})\s+${own}(?![\w$])`,
        String.raw`\bfunc\s+\([^)]*\)\s+${own}\b`,
        String.raw`\bexport\s*\{[^}]*(?<![\w$])${own}(?![\w$])`,
        String.raw`\bexports\.${own}(?![\w$])`,
        String.raw`^\s*(?:(?:public|private|protected|static|async|get|set|override)\s+)*${own}\s*\([^;]*\{\s*$`,
      ].join('|'),
      'u',
    ),
    new RegExp(String.raw`(?<![\w$.])['"]?${own}['"]?\s*(?::|=(?!=))`, 'u'),
  ];
}

const named = (name, sure) => ({ sure, needles: [name], levels: nameLevels(name) });

const element = (name, sure) => ({
  sure,
  needles: [name],
  levels: [new RegExp(String.raw`['"\x60\s.<#]${escaped(name)}(?![\w-])`, 'u')],
});

function commandOf(words) {
  const flag = words.findLast((word) => /^--\w/u.test(word));
  if (flag) {
    const bare = escaped(flag.slice(2));
    const own = String.raw`(?<![\w-])--${bare}(?![\w-])|(?<![\w-])['"]?${bare}['"]?\s*:\s*\{`;
    return { sure: true, needles: [flag.slice(2)], levels: [new RegExp(own, 'u')] };
  }
  const name = words.slice(1).findLast((word) => /^[a-z][\w:-]*$/u.test(word) && word !== 'run');
  if (!name) {
    return null;
  }
  const own = escaped(name);
  return {
    sure: true,
    needles: [name],
    levels: [new RegExp(String.raw`['"\x60]${own}['"\x60]|(?<![\w.$-])${own}\s*(?::|\()`, 'u')],
  };
}

const fileOf = (name) => {
  const base = name.split('/').at(-1);
  const piece = base.split(/<[^>]*>|\*/u).reduce((best, one) => (one.length > best.length ? one : best));
  return {
    sure: !TEMPLATE.test(name) && piece.length > 4,
    file: TEMPLATE.test(name) ? null : name.replace(/^\.\//u, ''),
    needles: [piece],
    levels: [new RegExp(escaped(piece), 'u')],
  };
};

const isCode = (word) => /^[A-Za-z_$][\w$.]*$/u.test(word) && /[a-z\d][A-Z]|[_$]/u.test(word);

const isCall = (word) => /^[A-Za-z_$][\w$.]*\(/u.test(word);

const lastName = (word) => word.replace(/\(.*$/u, '').split('.').findLast(Boolean);

function lookupIn(text, bins) {
  const words = text.split(/[\s,;]+/u).filter((word) => word && !LABEL.test(word));
  const [first] = words;
  if (!first) {
    return null;
  }
  const route = METHOD.test(first) ? words[1] : first;
  if (route?.startsWith('/')) {
    return routeOf(route);
  }
  const script = /^[\w./-]+\.(?:[cm]?js|ts|sh|py)$/u.test(first);
  if (words.length > 1 && (RUNNER.test(first) || script || bins.includes(first))) {
    const command = commandOf(words);
    if (command) {
      return command;
    }
  }
  if (/^--\w/u.test(first)) {
    return commandOf(['', first]);
  }
  const code = words.find((word) => isCall(word) || (isCode(word) && !FILE_NAME.test(word)));
  if (code) {
    return named(lastName(code), true);
  }
  const file = words.find((word) => FILE_NAME.test(word));
  if (file) {
    return fileOf(file);
  }
  if (words.length > 1) {
    return null;
  }
  if (/^[a-z][a-z\d]*(?:-[a-z\d]+)+$/u.test(first)) {
    return element(first, true);
  }
  return /^[A-Za-z][\w$]*$/u.test(first) ? named(first, false) : null;
}

export function lookupOf(name, bins = []) {
  const marked = /`(?<code>[^`]+)`/u.exec(String(name ?? ''))?.groups.code;
  return lookupIn((marked ?? String(name ?? '')).replace(/\s+\(.*$/u, '').trim(), bins);
}

export function componentOf(name) {
  const text = String(name ?? '')
    .replace(/\s+\(.*$/u, '')
    .replaceAll(/[`<>]/gu, '')
    .trim();
  const words = text.split(/\s+/u).filter((word) => /^[A-Za-z][\w-]*$/u.test(word));
  if (words.length === 0) {
    return null;
  }
  if (words.length === 1) {
    const [word] = words;
    if (word.includes('-')) {
      return element(word, true);
    }
    const own = named(word, isCode(word));
    if (!isCode(word)) {
      return own;
    }
    const tag = element(kebab(word.split(/(?<=[a-z\d])(?=[A-Z])/u)), false);
    return { ...own, needles: [...own.needles, ...tag.needles], levels: [...own.levels, ...tag.levels] };
  }
  const all = [named(pascal(words), false), named(camel(words), false), element(kebab(words), false)];
  return { sure: false, needles: all.flatMap((one) => one.needles), levels: all.flatMap((one) => one.levels) };
}

export function needlesOf(impact, bins = []) {
  const faces = list(impact?.interfaces).map((one) => lookupOf(one?.name, bins));
  const components = list(impact?.components).map((one) => componentOf(one?.name));
  return [...new Set([...faces, ...components].flatMap((one) => one?.needles ?? []))].filter(Boolean);
}
