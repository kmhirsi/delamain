// The colour tokens of the UI view: what is read of a colour, its contrast, and the audit of the head.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  GROUPS,
  NEED,
  SURFACES,
  allTokens,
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

test('every token the view shows is declared in the stylesheet of the shell', () => {
  const values = declared();
  for (const token of allTokens()) {
    assert.ok(values.light[token], `--${token} has a light value`);
    assert.ok(values.dark[token], `--${token} has a dark value`);
  }
  assert.equal(new Set(allTokens()).size, GROUPS.flatMap((g) => g.tokens).length + SURFACES.length);
});

test('every colour of the stylesheet passes on the canvas of both themes', () => {
  const rows = measure(declared());
  for (const row of rows) {
    for (const scheme of ['light', 'dark']) {
      const { ratio, ok } = row[scheme];
      assert.ok(ok, `--${row.token} in ${scheme}: ${ratio?.toFixed(2)}:1 is under ${NEED[row.need]}:1`);
    }
  }
  assert.deepEqual(auditOf(rows), { text: `${rows.length} colours pass in light and dark`, tone: 'green' });
});

test('the audit counts the checks that fail, and says when nothing was read', () => {
  const values = { light: { canvas: '#fff', grey: '#ccc' }, dark: { canvas: '#000', grey: '#ccc' } };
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

test('the tokens are written as CSS and as JSON', () => {
  const values = declared();
  const css = cssOf(values);
  assert.match(css, /^:root \{\n {2}color-scheme: light dark;\n/u);
  assert.match(css, / {2}--blue: light-dark\(#0969da, #4493f8\);\n/u);
  assert.match(css, / {2}--panel: light-dark\(#ffffff, #161b22\);\n/u);
  const json = JSON.parse(jsonOf(values));
  assert.deepEqual(json.blue, { light: '#0969da', dark: '#4493f8' });
  assert.deepEqual(Object.keys(json), allTokens());
});
