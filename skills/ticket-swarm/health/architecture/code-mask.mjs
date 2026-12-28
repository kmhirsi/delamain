const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^\n]|\b(?:return|typeof|case|in|of|void|yield|await|delete))$/u;
const RUST_CHAR = /^'(?:\\(?:u\{[^}]*\}|x..|.)|[^\\'\n])'/u;
const RUST_RAW = /^b?r(?<hashes>#*)"/u;
const C_RAW = /^R"(?<mark>[^()\\\s]{0,16})\(/u;
const BEFORE = 24;

const CLIKE = { line: ['//'], block: ['/*', '*/'] };
export const LEXES = {
  script: { ...CLIKE, quotes: ['"', "'"], template: true, regex: true },
  python: { line: ['#'], quotes: ['"""', "'''", '"', "'"] },
  go: { ...CLIKE, quotes: ['"', "'"], raw: '`' },
  rust: { ...CLIKE, nested: true, quotes: ['"'], open: true, rust: true },
  c: { ...CLIKE, quotes: ['"', "'"], cRaw: true },
  page: { line: [], block: ['<!--', '-->'], quotes: [] },
  proto: { ...CLIKE, quotes: ['"', "'"] },
};

function blockEnd(text, from, { block: [open, close], nested }) {
  let depth = 1;
  let at = from + open.length;
  while (at < text.length && depth > 0) {
    if (text.startsWith(close, at)) {
      depth -= 1;
      at += close.length;
    } else if (nested && text.startsWith(open, at)) {
      depth += 1;
      at += open.length;
    } else {
      at += 1;
    }
  }
  return at;
}

function quoteEnd(text, from, quote, lines) {
  let at = from + quote.length;
  while (at < text.length) {
    if (text[at] === '\\') {
      at += 2;
    } else if (text.startsWith(quote, at)) {
      return at + quote.length;
    } else if (!lines && text[at] === '\n') {
      return at;
    } else {
      at += 1;
    }
  }
  return text.length;
}

function regexEnd(text, from) {
  let inClass = false;
  for (let at = from + 1; at < text.length && text[at] !== '\n'; at++) {
    if (text[at] === '\\') {
      at += 1;
    } else if (text[at] === '[') {
      inClass = true;
    } else if (text[at] === ']') {
      inClass = false;
    } else if (text[at] === '/' && !inClass) {
      return at + 1;
    }
  }
  return -1;
}

function rawString(text, at, lex) {
  const head = text.slice(at, at + BEFORE);
  const wordBefore = /\w/u.test(text[at - 1] ?? '');
  if (lex.raw === text[at]) {
    const end = text.indexOf(lex.raw, at + 1);
    return { open: 1, close: 1, end: end < 0 ? text.length : end + 1 };
  }
  if (lex.rust && !wordBefore) {
    const raw = RUST_RAW.exec(head);
    if (raw) {
      const close = `"${raw.groups.hashes}`;
      const end = text.indexOf(close, at + raw[0].length);
      return { open: raw[0].length, close: close.length, end: end < 0 ? text.length : end + close.length };
    }
    const char = RUST_CHAR.exec(head);
    return char ? { open: 1, close: 1, end: at + char[0].length } : null;
  }
  const raw = lex.cRaw && !wordBefore ? C_RAW.exec(head) : null;
  if (!raw) {
    return null;
  }
  const close = `)${raw.groups.mark}"`;
  const end = text.indexOf(close, at + raw[0].length);
  return { open: raw[0].length, close: close.length, end: end < 0 ? text.length : end + close.length };
}

const blanked = (text) => text.replaceAll(/[^\n]/gu, ' ');

function stringAt(text, at, lex) {
  const raw = rawString(text, at, lex);
  if (raw) {
    return raw;
  }
  const quote = lex.quotes.find((one) => text.startsWith(one, at));
  if (!quote || (lex.cRaw && quote === "'" && /\d/u.test(text[at - 1] ?? ''))) {
    return null;
  }
  const end = quoteEnd(text, at, quote, lex.open || quote.length > 1);
  const closed = text.startsWith(quote, end - quote.length) && end - at >= 2 * quote.length;
  return { open: quote.length, close: closed ? quote.length : 0, end };
}

export function maskOf(text, lex) {
  let code = '';
  let bare = '';
  let at = 0;
  const holes = [];
  const put = (end, shown, kept = true) => {
    const from = text.slice(at, end);
    code += shown ?? from;
    bare += kept ? from : blanked(from);
    at = end;
  };
  const template = () => {
    let end = at;
    while (end < text.length && text[end] !== '`' && !text.startsWith('${', end)) {
      end += text[end] === '\\' ? 2 : 1;
    }
    end = Math.min(end, text.length);
    put(end, blanked(text.slice(at, end)));
    if (text[at] === '`') {
      put(at + 1);
    } else if (at < text.length) {
      put(at + 2);
      holes.push(0);
    }
  };
  while (at < text.length) {
    const char = text[at];
    if (lex.line.some((mark) => text.startsWith(mark, at))) {
      const end = text.indexOf('\n', at);
      const stop = end < 0 ? text.length : end;
      put(stop, blanked(text.slice(at, stop)), false);
    } else if (lex.block && text.startsWith(lex.block[0], at)) {
      const end = blockEnd(text, at, lex);
      put(end, blanked(text.slice(at, end)), false);
    } else if (lex.template && char === '`') {
      put(at + 1);
      template();
    } else if (holes.length > 0 && char === '{') {
      holes[holes.length - 1] += 1;
      put(at + 1);
    } else if (holes.length > 0 && char === '}') {
      put(at + 1);
      if (holes.at(-1) === 0) {
        holes.pop();
        template();
      } else {
        holes[holes.length - 1] -= 1;
      }
    } else if (lex.regex && char === '/' && REGEX_AFTER.test(code.slice(-BEFORE).trimEnd())) {
      const end = regexEnd(text, at);
      put(end < 0 ? at + 1 : end, end < 0 ? null : `/${blanked(text.slice(at + 1, end - 1))}/`);
    } else {
      const string = stringAt(text, at, lex);
      if (string) {
        const { open, close, end } = string;
        const inner = blanked(text.slice(at + open, end - close));
        put(end, `${text.slice(at, at + open)}${inner}${text.slice(end - close, end)}`);
      } else {
        put(at + 1);
      }
    }
  }
  return { code, bare };
}
