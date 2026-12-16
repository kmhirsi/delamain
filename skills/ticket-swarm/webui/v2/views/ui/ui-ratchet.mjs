export function rulesOf(source, file) {
  const text = source.replaceAll(/\/\*[\s\S]*?\*\//gu, '');
  const found = [];
  const stack = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '{') {
      stack.push(text.slice(start, index).split(/[;}]/u).at(-1).trim().replaceAll(/\s+/gu, ' '));
      start = index + 1;
    } else if (text[index] === '}') {
      const selector = stack.pop();
      const body = text.slice(start, index);
      if (!body.includes('{')) {
        found.push({ at: [...stack], selector, body });
      }
      start = index + 1;
    }
  }
  return found.map(({ at, selector, body }) => ({
    file,
    at,
    selector,
    decls: Object.fromEntries(
      body
        .split(';')
        .map((decl) => decl.split(/:(.*)/su).map((part) => part.trim()))
        .filter(([property, value]) => property && value),
    ),
  }));
}

const LENGTH = /(?<![\w.-])(-?\d*\.?\d+)(rem|px)\b/gu;
const HAS_LENGTH = /(?<![\w.-])-?\d*\.?\d+(?:rem|px)\b/u;
const COLOUR = /#[\da-f]{3,8}\b|\b(rgb|hsl|oklch|oklab|lab|lch)a?\(/iu;
const topLevel = (value) => {
  const parts = [''];
  let depth = 0;
  for (const char of value) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    if (char === ',' && depth === 0) {
      parts.push('');
    } else {
      parts[parts.length - 1] += char;
    }
  }
  return parts;
};
const outsideVar = (value) => value.replaceAll(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/gu, '');

export const COUNTS = {
  radius: (property, value) =>
    /^border(-[\w-]+)?-radius$/u.test(property) && HAS_LENGTH.test(outsideVar(value)) ? 1 : 0,
  shadow: (property, value) =>
    property === 'box-shadow' &&
    !/^(none|var\(--shadow-float\))$/u.test(value) &&
    topLevel(value).some((one) => !/^\s*inset\b/u.test(one) && !/^\s*0 0 0 /u.test(one))
      ? 1
      : 0,
  fontSize: (property, value) =>
    (property === 'font-size' || property === 'font') && HAS_LENGTH.test(outsideVar(value).split('/')[0]) ? 1 : 0,
  colour: (property, value) =>
    !property.startsWith('--') && !/^(-webkit-)?mask/u.test(property) && COLOUR.test(outsideVar(value)) ? 1 : 0,
  border: (property, value) =>
    /^border(-(top|right|bottom|left))?(-width)?$/u.test(property) &&
    [...value.matchAll(LENGTH)].some(([, n, unit]) => !(n === '1' && unit === 'px'))
      ? 1
      : 0,
  space: (property, value) =>
    /^(margin|padding)(-[\w-]+)?$|^(row-|column-)?gap$/u.test(property)
      ? [...outsideVar(value).matchAll(LENGTH)].filter(([, n, unit]) => !(Math.abs(Number(n)) === 1 && unit === 'px'))
          .length
      : 0,
};

export const KINDS = {
  radius: 'Radius not a token',
  shadow: 'Shadow not the token',
  fontSize: 'Font size not a token',
  space: 'Space not a token',
  colour: 'Colour outside a token',
  border: 'Border not 1 px',
};

export function handWritten(rules) {
  const out = [];
  for (const { file, selector, decls } of rules) {
    for (const [property, value] of Object.entries(decls)) {
      for (const [kind, count] of Object.entries(COUNTS)) {
        const n = count(property, value);
        if (n > 0) {
          out.push({ kind, file, selector, property, value, n });
        }
      }
    }
  }
  return out;
}

export function countsOf(found) {
  const counts = Object.fromEntries(Object.keys(COUNTS).map((kind) => [kind, 0]));
  for (const { kind, n } of found) {
    counts[kind] += n;
  }
  return counts;
}
