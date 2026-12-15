// The rules of the UI view (SPEC 5.15) that a stylesheet can break, held over every stylesheet of the Web UI.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');

/**
 * Every rule of every stylesheet under `webui/v2`, innermost blocks only:
 * `{ file, at: [enclosing at-rules], selector, decls: { property: value } }`.
 */
function rules() {
  const files = readdirSync(ROOT, { recursive: true })
    .filter((name) => name.endsWith('.css'))
    .map((name) => join(ROOT, name));
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8').replaceAll(/\/\*[\s\S]*?\*\//gu, '');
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
        if (!body.includes('{')) found.push({ file, at: [...stack], selector, body });
        start = index + 1;
      }
    }
    return found.map(({ at, selector, body }) => ({
      file: relative(ROOT, file).replaceAll('\\', '/'),
      at,
      selector,
      decls: Object.fromEntries(
        body
          .split(';')
          .map((decl) => decl.split(/:(.*)/su).map((part) => part.trim()))
          .filter(([property, value]) => property && value),
      ),
    }));
  });
}

const where = (rule) => `${rule.file}: ${rule.selector}`;

test('no stylesheet writes an italic', () => {
  const italic = rules().filter((rule) => /italic|oblique/u.test(rule.decls['font-style'] ?? ''));
  assert.deepEqual(italic.map(where), []);
});

test('capitals are only the section label (11 px, 600, 0.06 em) and the wordmark', () => {
  const label = { 'font-size': 'var(--text-label)', 'font-weight': '600', 'letter-spacing': '0.06em' };
  const wrong = rules()
    .filter((rule) => rule.decls['text-transform'] === 'uppercase' && rule.selector !== '.brand-name')
    .filter((rule) => Object.entries(label).some(([property, value]) => rule.decls[property] !== value));
  assert.deepEqual(wrong.map(where), []);
});

const parts = (selector) => selector.split(/,(?![^(]*\))/u).map((part) => part.trim());
const within = (rule, pattern) => rule.at.some((at) => pattern.test(at));

test('every animation stops with reduced motion', () => {
  const REDUCE = /prefers-reduced-motion:\s*reduce/u;
  const MAY_MOVE = /prefers-reduced-motion:\s*no-preference/u;
  const all = rules().filter((rule) => !within(rule, /^@keyframes/u));
  const stopped = new Set(
    all
      .filter((rule) => within(rule, REDUCE) && rule.decls.animation === 'none')
      .flatMap((rule) => parts(rule.selector)),
  );
  // An animation on a scroll timeline follows the hand on the scroll, not the clock.
  const moving = all.filter(
    (rule) =>
      (rule.decls.animation ?? rule.decls['animation-name'] ?? 'none') !== 'none' &&
      !/^scroll\(|^view\(/u.test(rule.decls['animation-timeline'] ?? '') &&
      !within(rule, MAY_MOVE) &&
      !within(rule, REDUCE),
  );
  // The stop must name the same selector, or a weaker one loses to the animation and it goes on moving.
  const wrong = moving.filter((rule) => parts(rule.selector).some((part) => !stopped.has(part)));
  assert.deepEqual(wrong.map(where), []);
});

test('the brand colours are only in the mark', () => {
  const wrong = rules().filter(
    (rule) =>
      !rule.selector.startsWith('.brand-cell-') &&
      Object.entries(rule.decls).some(
        ([property, value]) => !property.startsWith('--') && value.includes('var(--brand-'),
      ),
  );
  assert.deepEqual(wrong.map(where), []);
});

// ---- The ratchet of shape, space and type: what is written out by hand instead of with a token of SPEC 5.15 may
// only go down. Each count is the number of declarations (or lengths, for the grid) over every stylesheet.

const LENGTH = /(?<![\w.-])(-?\d*\.?\d+)(rem|px)\b/gu;
const HAS_LENGTH = /(?<![\w.-])-?\d*\.?\d+(?:rem|px)\b/u;
const COLOUR = /#[\da-f]{3,8}\b|\b(rgb|hsl|oklch|oklab|lab|lch)a?\(/iu;
const outsideVar = (value) => value.replaceAll(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/gu, '');

/** What each rule of the ratchet counts in one declaration. */
const COUNTS = {
  // A radius written as a length, not as one of the three radius tokens (a circle and a square corner are free).
  radius: (property, value) =>
    /^border(-[\w-]+)?-radius$/u.test(property) && HAS_LENGTH.test(outsideVar(value)) ? 1 : 0,
  // A shadow with depth that is not the shadow token. An inset bar and a ring with no blur are lines, not depth.
  shadow: (property, value) =>
    property === 'box-shadow' &&
    !/^(none|var\(--shadow-float\))$/u.test(value) &&
    value.split(/,(?![^(]*\))/u).some((one) => !/^\s*inset\b/u.test(one) && !/^\s*0 0 0 /u.test(one))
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
  // A length of margin, padding or gap that is off the grid of 4 px.
  offGrid: (property, value) =>
    /^(margin|padding)(-[\w-]+)?$|^(row-|column-)?gap$/u.test(property)
      ? [...outsideVar(value).matchAll(LENGTH)].filter(
          ([, n, unit]) => (Number(n) * (unit === 'rem' ? 16 : 1)) % 4 !== 0,
        ).length
      : 0,
};

function ratchet() {
  const counts = Object.fromEntries(Object.keys(COUNTS).map((name) => [name, 0]));
  for (const { decls } of rules()) {
    for (const [property, value] of Object.entries(decls)) {
      for (const [name, count] of Object.entries(COUNTS)) {
        counts[name] += count(property, value);
      }
    }
  }
  return counts;
}

test('the stylesheets write no more radii, shadows, font sizes, off-grid lengths, colours or borders by hand than the baseline', () => {
  const written = JSON.parse(readFileSync(join(import.meta.dirname, 'ui-rules.baseline.json'), 'utf8'));
  const counts = ratchet();
  const baseline = Object.fromEntries(Object.keys(counts).map((name) => [name, written[name] ?? 0]));
  const over = Object.keys(counts).filter((name) => counts[name] > baseline[name]);
  const under = Object.keys(counts).filter((name) => counts[name] < baseline[name]);
  const said = (names) => names.map((name) => `${name} ${counts[name]} (baseline ${baseline[name]})`).join(', ');
  assert.deepEqual(over, [], `Written by hand over the baseline: ${said(over)}. Use a token of SPEC 5.15.`);
  assert.deepEqual(under, [], `Under the baseline: ${said(under)}. Lower it in ui-rules.baseline.json.`);
});

test('the ratchet counts what it says it counts', () => {
  assert.equal(COUNTS.radius('border-radius', '0.4rem'), 1);
  assert.equal(COUNTS.radius('border-top-left-radius', 'var(--radius-node)'), 0);
  assert.equal(COUNTS.radius('border-radius', '50%'), 0);
  assert.equal(COUNTS.shadow('box-shadow', '0 2px 6px rgb(0 0 0 / 20%)'), 1);
  assert.equal(COUNTS.shadow('box-shadow', 'var(--shadow-float)'), 0);
  assert.equal(COUNTS.shadow('box-shadow', 'inset 3px 0 var(--amber)'), 0);
  assert.equal(COUNTS.shadow('box-shadow', '0 0 0 2px var(--blue)'), 0);
  assert.equal(COUNTS.fontSize('font', '600 0.6875rem var(--mono)'), 1);
  assert.equal(COUNTS.fontSize('font-size', 'var(--text-body)'), 0);
  assert.equal(COUNTS.offGrid('padding', '0.375rem 0.5rem'), 1);
  assert.equal(COUNTS.offGrid('gap', '0.625rem'), 1);
  assert.equal(COUNTS.offGrid('margin', 'var(--space-2) 1px 2px'), 2);
  assert.equal(COUNTS.offGrid('width', '3px'), 0);
  assert.equal(COUNTS.colour('color', '#fff'), 1);
  assert.equal(COUNTS.colour('background', 'rgb(0 0 0 / 30%)'), 1);
  assert.equal(COUNTS.colour('--cb-around', '#123456'), 0);
  assert.equal(COUNTS.colour('color', 'var(--muted, #888)'), 0);
  assert.equal(COUNTS.colour('mask-image', 'linear-gradient(#000, transparent)'), 0);
  assert.equal(COUNTS.border('border', '1px solid var(--line)'), 0);
  assert.equal(COUNTS.border('border-left', '3px solid var(--amber)'), 1);
  assert.equal(COUNTS.border('border-radius', '3px'), 0);
});

test('no page shows a raw exception, a status code or an HTTP line: shell/failure.mjs says it in words', () => {
  const sources = readdirSync(ROOT, { recursive: true }).filter(
    (file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs') && !file.endsWith('failure.mjs'),
  );
  const raw = /\berror\.message\b|answered \$\{|`HTTP \$\{/u;
  const found = sources.filter((file) => raw.test(readFileSync(join(ROOT, file), 'utf8')));
  assert.deepEqual(found, [], 'Show a failure with failureOf or refusalWords of shell/failure.mjs.');
});
