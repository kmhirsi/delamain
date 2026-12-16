// The lockups in docs/brand (the README shows them) are the ones the UI view downloads: the same generator, in the
// colours of shell.css. Run with WRITE_BRAND=1 to write them again after a change to the mark or its colours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { lockupSvg } from './ui-mark.mjs';

const root = new URL('../../../../../../', import.meta.url);
const css = readFileSync(new URL('skills/ticket-swarm/webui/v2/shell/shell.css', root), 'utf8');

/** The colour of token `name` in `scheme`, from its `light-dark(light, dark)` value in shell.css. */
function colour(name, scheme) {
  const found = new RegExp(`--${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`, 'iu').exec(css);
  assert.ok(found, `--${name} is a light-dark() pair of hex colours in shell.css`);
  return scheme === 'light' ? found[1] : found[2];
}

const lockupOf = (scheme) =>
  lockupSvg({
    h: colour('brand-tier-1', scheme),
    s: colour('brand-tier-2', scheme),
    o: colour('brand-tier-3', scheme),
    text: colour('text', scheme),
  });

for (const scheme of ['dark', 'light']) {
  test(`docs/brand/delamain-lockup-${scheme}.svg is the lockup the UI view generates`, () => {
    const file = new URL(`docs/brand/delamain-lockup-${scheme}.svg`, root);
    if (process.env.WRITE_BRAND) {
      writeFileSync(file, lockupOf(scheme));
    }
    const kept = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    assert.equal(kept, lockupOf(scheme), 'the file drifted from the generator: run this test with WRITE_BRAND=1');
  });
}
