// The rules of the UI view (SPEC 5.15) that a stylesheet can break, held over every stylesheet of the Web UI.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { APPROVAL, BASELINE, KEPT } from './ui-exceptions.mjs';
import { COUNTS, countsOf, handWritten, rulesOf } from './ui-ratchet.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

/** Every rule of every stylesheet under `webui/v2`, innermost blocks only (`rulesOf` of ui-ratchet.mjs). */
function rules() {
  return readdirSync(ROOT, { recursive: true })
    .filter((name) => name.endsWith('.css'))
    .flatMap((name) => rulesOf(readFileSync(join(ROOT, name), 'utf8'), name.replaceAll('\\', '/')));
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

// The counting is in ui-ratchet.mjs, shared with the Exceptions of the UI view; the approved counts are BASELINE of
// ui-exceptions.mjs.

test('the stylesheets write no more radii, shadows, font sizes, spaces, colours or borders by hand than the baseline', () => {
  const counts = countsOf(handWritten(rules()));
  const baseline = Object.fromEntries(Object.keys(counts).map((name) => [name, BASELINE[name] ?? 0]));
  const over = Object.keys(counts).filter((name) => counts[name] > baseline[name]);
  const under = Object.keys(counts).filter((name) => counts[name] < baseline[name]);
  const said = (names) => names.map((name) => `${name} ${counts[name]} (baseline ${baseline[name]})`).join(', ');
  assert.deepEqual(over, [], `Written by hand over the baseline: ${said(over)}. Use a token of SPEC 5.15.`);
  assert.deepEqual(under, [], `Under the baseline: ${said(under)}. Lower BASELINE in ui-exceptions.mjs.`);
});

test('the ratchet counts what it says it counts', () => {
  assert.equal(COUNTS.radius('border-radius', '0.4rem'), 1);
  assert.equal(COUNTS.radius('border-top-left-radius', 'var(--radius-node)'), 0);
  assert.equal(COUNTS.radius('border-radius', '50%'), 0);
  assert.equal(COUNTS.shadow('box-shadow', '0 2px 6px rgb(0 0 0 / 20%)'), 1);
  assert.equal(COUNTS.shadow('box-shadow', 'var(--shadow-float)'), 0);
  assert.equal(COUNTS.shadow('box-shadow', 'inset 3px 0 var(--amber)'), 0);
  assert.equal(COUNTS.shadow('box-shadow', '0 0 0 2px var(--blue)'), 0);
  assert.equal(COUNTS.shadow('box-shadow', '0 0 0 var(--bar) color-mix(in srgb, var(--blue) 25%, transparent)'), 0);
  assert.equal(COUNTS.fontSize('font', '600 0.6875rem var(--mono)'), 1);
  assert.equal(COUNTS.fontSize('font-size', 'var(--text-body)'), 0);
  assert.equal(COUNTS.space('padding', '0.375rem 0.5rem'), 2);
  assert.equal(COUNTS.space('gap', 'var(--space-2)'), 0);
  assert.equal(COUNTS.space('margin', 'var(--space-2) 1px 0 2px'), 1);
  assert.equal(COUNTS.space('margin-top', '-1px'), 0);
  assert.equal(COUNTS.space('padding', 'calc(var(--space-4) + var(--space-half))'), 0);
  assert.equal(COUNTS.space('width', '3px'), 0);
  assert.equal(COUNTS.border('border-left', 'var(--bar) solid var(--amber)'), 0);
  assert.equal(COUNTS.colour('color', '#fff'), 1);
  assert.equal(COUNTS.colour('background', 'rgb(0 0 0 / 30%)'), 1);
  assert.equal(COUNTS.colour('--cb-around', '#123456'), 0);
  assert.equal(COUNTS.colour('color', 'var(--muted, #888)'), 0);
  assert.equal(COUNTS.colour('mask-image', 'linear-gradient(#000, transparent)'), 0);
  assert.equal(COUNTS.border('border', '1px solid var(--line)'), 0);
  assert.equal(COUNTS.border('border-left', '3px solid var(--amber)'), 1);
  assert.equal(COUNTS.border('border-radius', '3px'), 0);
});

test('each approved exception is still a rule of its stylesheet, and says why', () => {
  assert.match(APPROVAL.ticket, /^#\d+$/u);
  const all = rules();
  const gone = KEPT.filter(
    ({ selector, file }) => !all.some((rule) => rule.file === file && rule.selector.split(/,\s*/u).includes(selector)),
  );
  assert.deepEqual(gone, [], 'A kept piece that is gone leaves KEPT of ui-exceptions.mjs.');
  assert.deepEqual(
    KEPT.filter(({ why, view }) => !why || !view),
    [],
  );
});

test('no page shows a raw exception, a status code or an HTTP line: shell/failure.mjs says it in words', () => {
  const sources = readdirSync(ROOT, { recursive: true }).filter(
    (file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs') && !file.endsWith('failure.mjs'),
  );
  const raw = /\berror\.message\b|answered \$\{|`HTTP \$\{/u;
  const found = sources.filter((file) => raw.test(readFileSync(join(ROOT, file), 'utf8')));
  assert.deepEqual(found, [], 'Show a failure with failureOf or refusalWords of shell/failure.mjs.');
});
