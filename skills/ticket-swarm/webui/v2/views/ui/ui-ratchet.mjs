// The ratchet of shape, space and type (SPEC 5.15): what a stylesheet writes out by hand instead of with a token.
// Pure, with no DOM and no file system, so the rule test (`ui-rules.test.mjs`, over the files) and the Exceptions of
// the UI view (over the stylesheets the page loads) count the same things the same way.

/**
 * The rules of one stylesheet's text, innermost blocks only: `{ file, at: [enclosing at-rules], selector, decls }`.
 * @param {string} source
 * @param {string} file
 */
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
/** The parts of a list value split at its top-level commas, not at those inside a function. */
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

/** What each rule of the ratchet counts in one declaration. */
export const COUNTS = {
  // A radius written as a length, not as one of the three radius tokens (a circle and a square corner are free).
  radius: (property, value) =>
    /^border(-[\w-]+)?-radius$/u.test(property) && HAS_LENGTH.test(outsideVar(value)) ? 1 : 0,
  // A shadow with depth that is not the shadow token. An inset bar and a ring with no blur are lines, not depth.
  shadow: (property, value) =>
    property === 'box-shadow' &&
    !/^(none|var\(--shadow-float\))$/u.test(value) &&
    topLevel(value).some((one) => !/^\s*inset\b/u.test(one) && !/^\s*0 0 0 /u.test(one))
      ? 1
      : 0,
  // A font size written as a length, in font-size or in the font shorthand, not as one of the type tokens.
  fontSize: (property, value) =>
    (property === 'font-size' || property === 'font') && HAS_LENGTH.test(outsideVar(value).split('/')[0]) ? 1 : 0,
  // A colour written out, not a token. A token is defined as a custom property, and a mask is not seen.
  colour: (property, value) =>
    !property.startsWith('--') && !/^(-webkit-)?mask/u.test(property) && COLOUR.test(outsideVar(value)) ? 1 : 0,
  // A border that is not 1 px wide: the one weight of a line.
  border: (property, value) =>
    /^border(-(top|right|bottom|left))?(-width)?$/u.test(property) &&
    [...value.matchAll(LENGTH)].some(([, n, unit]) => !(n === '1' && unit === 'px'))
      ? 1
      : 0,
  // A length of margin, padding or gap written out, not a space token (or a calc of them). Zero is free, and so is
  // one pixel, which makes up for a line beside the box.
  space: (property, value) =>
    /^(margin|padding)(-[\w-]+)?$|^(row-|column-)?gap$/u.test(property)
      ? [...outsideVar(value).matchAll(LENGTH)].filter(([, n, unit]) => !(Math.abs(Number(n)) === 1 && unit === 'px'))
          .length
      : 0,
};

/** The name of each kind of the ratchet, as the UI view says it. */
export const KINDS = {
  radius: 'Radius not a token',
  shadow: 'Shadow not the token',
  fontSize: 'Font size not a token',
  space: 'Space not a token',
  colour: 'Colour outside a token',
  border: 'Border not 1 px',
};

/**
 * Each declaration written by hand in `rules`: `{ kind, file, selector, property, value, n }`, `n` the count it adds.
 * @param {ReturnType<typeof rulesOf>} rules
 */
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

/** The count of each kind in `found` (from `handWritten`). */
export function countsOf(found) {
  const counts = Object.fromEntries(Object.keys(COUNTS).map((kind) => [kind, 0]));
  for (const { kind, n } of found) {
    counts[kind] += n;
  }
  return counts;
}
