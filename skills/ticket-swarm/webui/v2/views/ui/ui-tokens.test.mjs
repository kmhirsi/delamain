// The colour tokens of the UI view: what is read of a colour, its contrast, and the audit of the head.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  COMPONENTS,
  GROUPS,
  NEED,
  SURFACES,
  allTokens,
  alphaOf,
  auditOf,
  contrast,
  cssOf,
  hexOf,
  jsonOf,
  measure,
  parseColor,
} from './ui-tokens.mjs';

const CSS = readFileSync(path.join(import.meta.dirname, '..', '..', 'shell', 'shell.css'), 'utf8');

/** The values of the tokens as the stylesheet of the shell declares them: `{ light: {…}, dark: {…} }`. */
function declared() {
  const values = { light: {}, dark: {} };
  for (const [, token, light, dark] of CSS.matchAll(/--([\w-]+): light-dark\((#[\da-f]+), (#[\da-f]+)\);/giu)) {
    values.light[token] = light;
    values.dark[token] = dark;
  }
  return values;
}

test('a colour is read from hex and from rgb()', () => {
  assert.deepEqual(parseColor('#fff'), [255, 255, 255]);
  assert.deepEqual(parseColor('#0969da'), [9, 105, 218]);
  assert.deepEqual(parseColor('rgb(9, 105, 218)'), [9, 105, 218]);
  assert.deepEqual(parseColor('rgba(9 105 218 / 0.5)'), [9, 105, 218]);
  assert.equal(parseColor('blue'), null);
  assert.equal(parseColor(), null);
  assert.equal(hexOf('rgb(9, 105, 218)'), '#0969da');
  assert.equal(hexOf('#FFF'), '#ffffff');
  assert.equal(hexOf('blue'), 'blue');
});

test('the contrast is the one of WCAG', () => {
  assert.equal(contrast('#000', '#fff'), 21);
  assert.equal(contrast('#fff', '#000'), 21);
  assert.equal(contrast('#777', '#777'), 1);
  assert.equal(contrast('#767676', '#fff').toFixed(2), '4.54');
  assert.equal(contrast('blue', '#fff'), null);
});

test('the opacity of a colour is read from rgb(), rgba() and hex with alpha', () => {
  assert.equal(alphaOf('#0969da'), 1);
  assert.equal(alphaOf('rgb(9 105 218)'), 1);
  assert.equal(alphaOf('rgba(9, 105, 218, 0.5)'), 0.5);
  assert.equal(alphaOf('rgb(0 0 0 / 30%)'), 0.3);
  assert.equal(alphaOf('#00000080'), 128 / 255);
  assert.equal(alphaOf('#0008'), 136 / 255);
  assert.deepEqual(parseColor('#11223344'), [17, 34, 51]);
  assert.equal(alphaOf('blue'), null);
});

test('a translucent colour is measured as the page paints it: blended over the canvas', () => {
  // Black at 30 % on white paints rgb(179 179 179), far from the 21:1 of black.
  assert.equal(contrast('rgb(0 0 0 / 30%)', '#fff').toFixed(2), contrast('#b3b3b3', '#fff').toFixed(2));
  assert.ok(contrast('rgb(0 0 0 / 30%)', '#fff') < 2.5);
  // Fully transparent is the canvas itself.
  assert.equal(contrast('rgba(255, 0, 0, 0)', '#0d1117'), 1);
  // Opaque colours are untouched.
  assert.equal(contrast('#000', '#fff'), 21);
});

test('every token the view shows is declared in the stylesheet of the shell', () => {
  const values = declared();
  for (const token of allTokens()) {
    assert.ok(values.light[token], `--${token} has a light value`);
    assert.ok(values.dark[token], `--${token} has a dark value`);
  }
  assert.equal(new Set(allTokens()).size, GROUPS.flatMap((g) => g.tokens).length + SURFACES.length);
});

test('every colour of the stylesheet passes on each surface it sits on, in both themes', () => {
  const rows = measure(declared());
  for (const row of rows) {
    for (const scheme of ['light', 'dark']) {
      const { ratio, ok, on } = row[scheme];
      assert.ok(ok, `--${row.token} in ${scheme}: ${ratio?.toFixed(2)}:1 on --${on} is under ${NEED[row.need]}:1`);
    }
  }
  assert.deepEqual(auditOf(rows), { text: `${rows.length} colours pass in light and dark`, tone: 'green' });
});

const surfaces = (colour) => ({ canvas: colour, panel: colour, raised: colour });

test('the audit counts the checks that fail, and says when nothing was read', () => {
  const values = { light: { ...surfaces('#fff'), grey: '#ccc' }, dark: { ...surfaces('#000'), grey: '#ccc' } };
  const rows = measure(values).filter((row) => row.token === 'grey');
  assert.equal(rows[0].light.ok, false);
  assert.equal(rows[0].dark.ok, true);
  assert.deepEqual(auditOf(rows), { text: '1 of 2 colour checks fail', tone: 'red' });
  assert.deepEqual(auditOf([]), { text: 'No colour was read', tone: 'amber' });
  assert.equal(
    measure({}).every((row) => row.light.ratio === null && !row.light.ok),
    true,
  );
});

test('a colour keeps its worst surface, and --on-solid is measured on the solid state colours', () => {
  const light = { canvas: '#ffffff', panel: '#ffffff', raised: '#eeeeee', blue: '#0969da', muted: '#767676' };
  const muted = measure({ light, dark: light }).find((row) => row.token === 'muted');
  assert.equal(muted.light.on, 'raised');
  assert.equal(muted.light.ok, false);
  assert.equal(Math.round(muted.light.ratio * 100), Math.round(contrast('#767676', '#eeeeee') * 100));
  const solids = { grey: '#636c76', blue: '#0969da', purple: '#8250df', green: '#1a7f37', amber: '#976500' };
  const onSolid = measure({ light: { ...solids, red: '#ff8080', 'on-solid': '#ffffff' } }).find(
    (row) => row.token === 'on-solid',
  );
  assert.equal(onSolid.light.on, 'red');
  assert.equal(onSolid.light.ok, false);
});

test('the tokens are written as CSS and as JSON', () => {
  const values = declared();
  const css = cssOf(values);
  assert.match(css, /^:root \{\n {2}color-scheme: light dark;\n/u);
  assert.match(css, / {2}--blue: light-dark\(#0969da, #4493f8\);\n/u);
  assert.match(css, / {2}--panel: light-dark\(#ffffff, #161b22\);\n/u);
  const json = JSON.parse(jsonOf(values));
  assert.deepEqual(json.blue, { light: '#0969da', dark: '#4493f8' });
  assert.deepEqual(Object.keys(json), allTokens());
  const scale = { 'space-2': '0.5rem', bar: '0.1875rem' };
  assert.match(cssOf(values, scale), / {2}--space-2: 0\.5rem;\n {2}--bar: 0\.1875rem;\n\}/u);
  assert.deepEqual(JSON.parse(jsonOf(values, scale))['space-2'], { value: '0.5rem' });
});

test('COMPONENTS names each component of the UI view, in its order', () => {
  const source = readFileSync(path.join(import.meta.dirname, 'ui.mjs'), 'utf8');
  const section = source.slice(source.indexOf('function componentsSection'));
  const named = [...section.matchAll(/^ {4}\[\r?\n {6}'([^']+)',$/gmu)].map((m) => m[1]);
  assert.deepEqual(named.slice(0, COMPONENTS.length), COMPONENTS);
});
