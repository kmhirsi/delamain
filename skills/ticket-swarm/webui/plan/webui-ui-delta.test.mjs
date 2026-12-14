// The UI delta of a mockup against the tokens and classes of the app (SPEC 5.12).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classesOf, coloursOf, cssOf, deltaOf, propertiesOf, selectorClasses } from './webui-ui-delta.mjs';

const HTML = `<!doctype html><html><head><style>
:root{--blue:#4493f8;--canvas:#0d1117;--code-key:#ff7b72;--ui:'Segoe UI';--red:#f00}
/* #123456 in a comment */
.chip{color:var(--blue);border:1px solid rgb(255 255 255/70%)}
.code .key{color:#FF7B72}.code .str{color:#a5d6ff}.x{color:#ff7b72}
</style></head><body class="sheet"><span class="chip live" style="color:#8b949e">a</span>
<div class='code'><b class="key">k</b></div></body></html>`;

const TOKENS = {
  dark: { blue: 'rgb(68, 147, 248)', canvas: 'rgb(13, 17, 23)', red: 'rgb(248, 81, 73)' },
  light: { blue: 'rgb(9, 105, 218)', canvas: 'rgb(255, 255, 255)', red: 'rgb(207, 34, 46)' },
};

test('cssOf reads the style elements and attributes without comments', () => {
  const css = cssOf(HTML);
  assert.match(css, /color:#8b949e/u);
  assert.doesNotMatch(css, /123456/u);
});

test('propertiesOf and coloursOf split the tokens from the raw colours', () => {
  assert.equal(propertiesOf(HTML)['code-key'], '#ff7b72');
  assert.equal(propertiesOf(HTML).ui, "'Segoe UI'");
  assert.deepEqual(coloursOf(HTML), [
    { colour: '#ff7b72', count: 2 },
    { colour: 'rgb(255 255 255/70%)', count: 1 },
    { colour: '#a5d6ff', count: 1 },
    { colour: '#8b949e', count: 1 },
  ]);
});

test('classesOf lists each class once, in order', () => {
  assert.deepEqual(classesOf(HTML), ['sheet', 'chip', 'live', 'code', 'key']);
});

test('deltaOf finds new tokens, drifted tokens, raw colours with their contrast, and class reuse', () => {
  const delta = deltaOf(HTML, { tokens: TOKENS, appClasses: new Set(['chip', 'sheet']) });
  assert.deepEqual(
    delta.fresh.map((f) => [f.name, f.value]),
    [['code-key', '#ff7b72']],
  );
  assert.ok(delta.fresh[0].dark > 4.5);
  assert.deepEqual(
    delta.drift.map(({ name, value, app }) => ({ name, value, app })),
    [{ name: 'red', value: '#ff0000', app: '#f85149' }],
  );
  assert.ok(delta.drift[0].dark > 3);
  const key = delta.raw.find((r) => r.colour === '#ff7b72');
  assert.ok(key.dark > 4.5 && key.light < 4.5);
  assert.equal(key.ok, false);
  assert.deepEqual(delta.kept, ['sheet', 'chip']);
  assert.deepEqual(delta.added, ['live', 'code', 'key']);
});

test('selectorClasses reads the class names of selector texts', () => {
  assert.deepEqual(
    [...selectorClasses(['.a .b-c > p', 'button.primary:hover', '#id', '.x,.y'])],
    ['a', 'b-c', 'primary', 'x', 'y'],
  );
});

test('deltaOf measures a translucent raw colour blended over each canvas', () => {
  const html = '<style>.veil{color:rgb(0 0 0 / 30%)}.ink{color:#00000080}</style>';
  const delta = deltaOf(html, { tokens: TOKENS, appClasses: [] });
  const veil = delta.raw.find((r) => r.colour === 'rgb(0 0 0 / 30%)');
  assert.ok(veil.light < 4.5, `black at 30 % on the light canvas is faint: ${veil.light}`);
  assert.ok(veil.dark < 1.5, `black at 30 % on the dark canvas is nearly the canvas: ${veil.dark}`);
  assert.equal(veil.ok, false);
  assert.ok(
    delta.raw.some((r) => r.colour === '#00000080'),
    'an 8-digit hex is read whole',
  );
});
