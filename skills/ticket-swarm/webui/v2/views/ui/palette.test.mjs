// The model colours of the shell can be told apart, by everyone, and none reads as a state (#407).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CVD_TARGET, NORMAL_FLOOR, checkPalette, deltaE, lightChroma } from './palette.mjs';

const CSS = readFileSync(path.join(import.meta.dirname, '..', '..', 'shell', 'shell.css'), 'utf8');

/** The light and dark value of a token of the shell. */
function token(name) {
  const match = CSS.match(new RegExp(`--${name}: light-dark\\((#[\\da-f]{6}), (#[\\da-f]{6})\\);`, 'iu'));
  assert.ok(match, `--${name} is declared with light-dark()`);
  return { light: match[1], dark: match[2] };
}

const MODELS = ['tier-1', 'tier-2', 'tier-3'];

for (const scheme of ['light', 'dark']) {
  test(`the model colours pass the palette checks in ${scheme}, every pair compared`, () => {
    const palette = MODELS.map((name) => token(name)[scheme]);
    const result = checkPalette(palette, scheme);
    assert.ok(result.band, `${palette.join(' ')}: a lightness is outside the band of ${scheme}`);
    assert.ok(result.chroma, `${palette.join(' ')}: a colour reads as grey`);
    assert.ok(result.cvd >= CVD_TARGET, `worst ΔE under simulated CVD is ${result.cvd.toFixed(1)}`);
    assert.ok(result.normal >= NORMAL_FLOOR, `worst ΔE for full colour vision is ${result.normal.toFixed(1)}`);
  });

  test(`Tier 3 is not read as the red of a failure in ${scheme}`, () => {
    const distance = deltaE(token('tier-3')[scheme], token('red')[scheme]);
    assert.ok(distance >= NORMAL_FLOOR, `Tier 3 is ΔE ${distance.toFixed(1)} from red`);
  });
}

test('the checks catch the colours #407 replaced', () => {
  // The light model colours before #407: Sonnet read as grey, and Opus sat ΔE 12 from red.
  const before = checkPalette(['#467500', '#04758a', '#b5267a'], 'light');
  assert.equal(before.chroma, false);
  assert.ok(before.cvd < CVD_TARGET);
  assert.ok(deltaE('#b5267a', '#cf222e') < NORMAL_FLOOR);
});

test('the colour maths: same colours are 0 apart, and black and white are at the ends of lightness', () => {
  assert.equal(deltaE('#0969da', '#0969da'), 0);
  assert.equal(deltaE('#0969da', '#0969da', 'protan'), 0);
  assert.ok(Math.abs(lightChroma('#ffffff').L - 1) < 1e-3);
  assert.ok(lightChroma('#000000').L < 1e-3);
  assert.ok(lightChroma('#808080').C < 1e-3);
  assert.ok(deltaE('#ff0000', '#00ff00') > deltaE('#ff0000', '#00ff00', 'deutan'));
});
