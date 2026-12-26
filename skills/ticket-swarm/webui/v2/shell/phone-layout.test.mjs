import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PHONE } from './device.mjs';

const V2 = path.join(import.meta.dirname, '..');
const TOUCH = PHONE.split(', ').filter((one) => one.includes('device'));
const SMALL = ['(width < 600px)', '(width < 900px) and (height < 500px)', ...TOUCH].join(', ');
const OF_THE_PHONE = /899px|900px|max-device/u;
const WIDE = new Set(['(width >= 900px)', '(width >= 900px) and (height >= 500px)']);

const oneLine = (text) => text.replaceAll(/\s+/gu, ' ').trim();

test('a touch screen is a phone by its shorter side, so a phone on its side stays one', () => {
  assert.deepEqual(TOUCH, [
    '(pointer: coarse) and (max-device-width: 599px)',
    '(pointer: coarse) and (max-device-height: 599px)',
  ]);
});

test('each stylesheet and module chooses the phone layout by the one rule', () => {
  const files = readdirSync(V2, { recursive: true }).map((name) => name.replaceAll('\\', '/'));
  const seen = [];
  for (const name of files.filter((file) => file.endsWith('.css'))) {
    for (const [, query] of readFileSync(path.join(V2, name), 'utf8').matchAll(/@media ([^{]+)\{/gu)) {
      const asked = oneLine(query);
      if (OF_THE_PHONE.test(asked) && !WIDE.has(asked)) {
        seen.push(name);
        assert.ok([PHONE, SMALL].includes(asked), `${name}: @media ${asked}`);
      }
    }
  }
  assert.ok(seen.length >= 8, seen.join(', '));
  for (const name of files.filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'))) {
    if (name !== 'shell/device.mjs') {
      assert.doesNotMatch(readFileSync(path.join(V2, name), 'utf8'), /(?:899|900)px/u, name);
    }
  }
});
