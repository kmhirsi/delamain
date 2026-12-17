import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { drawnOf, needOf, pngPixels, ratioOf, steadyOf } from './drawn.mjs';

const CRC = Buffer.alloc(4);

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), data, CRC]);
}

function pngOf(width, height, paint, { filter = 0 } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  let above = Buffer.alloc(width * 3);
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(width * 3);
    for (let x = 0; x < width; x += 1) {
      row.set(paint(x, y), x * 3);
    }
    const coded = Buffer.from(row);
    if (filter === 1) {
      for (let i = 3; i < coded.length; i += 1) {
        coded[i] = (row[i] - row[i - 3]) & 0xff;
      }
    } else if (filter === 2) {
      for (let i = 0; i < coded.length; i += 1) {
        coded[i] = (row[i] - above[i]) & 0xff;
      }
    }
    rows.push(Buffer.from([filter]), coded);
    above = row;
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const gradient = (x, y) => [x * 10, y * 20, (x + y) * 5];

test('pngPixels decodes 8-bit RGB with none, sub and up filters', () => {
  for (const filter of [0, 1, 2]) {
    const image = pngPixels(pngOf(6, 4, gradient, { filter }));
    assert.equal(image.width, 6);
    assert.equal(image.height, 4);
    const at = (3 * 6 + 5) * 3;
    assert.deepEqual([...image.data.subarray(at, at + 3)], gradient(5, 3));
  }
});

test('pngPixels answers null for bytes that are not a PNG it reads', () => {
  assert.equal(pngPixels(Buffer.from('not a png at all, just some words here')), null);
});

test('ratioOf gives 21 for black on white and 1 for one colour', () => {
  assert.equal(Math.round(ratioOf([0, 0, 0], [255, 255, 255])), 21);
  assert.equal(ratioOf([90, 90, 90], [90, 90, 90]), 1);
});

test('needOf asks 3:1 of large or bold-large text and 4.5:1 of the rest', () => {
  assert.equal(needOf({ size: 24, bold: false }), 3);
  assert.equal(needOf({ size: 19, bold: true }), 3);
  assert.equal(needOf({ size: 19, bold: false }), 4.5);
});

test('drawnOf groups low text by its colours and keeps boxes in viewport fractions', () => {
  const dark = [10, 12, 13];
  const image = pngPixels(pngOf(40, 20, (x) => (x < 20 ? dark : [255, 255, 255])));
  const texts = [
    { text: 'faint', x: 2, y: 2, w: 8, h: 4, fg: [49, 55, 58, 1], size: 14, bold: false },
    { text: 'faint too', x: 2, y: 5, w: 8, h: 4, fg: [49, 55, 58, 1], size: 14, bold: false },
    { text: 'clear', x: 12, y: 2, w: 8, h: 4, fg: [0, 0, 0, 1], size: 14, bold: false },
  ];
  const drawn = drawnOf({ image, texts, size: { width: 20, height: 10 } });
  assert.equal(drawn.checked, 3);
  assert.equal(drawn.low.length, 1);
  const [group] = drawn.low;
  assert.equal(group.fg, '#31373a');
  assert.equal(group.bg, '#0a0c0d');
  assert.equal(group.count, 2);
  assert.equal(group.need, 4.5);
  assert.ok(group.ratio < 2);
  assert.deepEqual(group.samples, ['faint', 'faint too']);
  assert.deepEqual(group.boxes[0], { x: 0.1, y: 0.2, w: 0.4, h: 0.4 });
});

test('drawnOf blends see-through text over what is behind it', () => {
  const image = pngPixels(pngOf(10, 10, () => [255, 255, 255]));
  const texts = [{ text: 'ghost', x: 0, y: 0, w: 10, h: 10, fg: [0, 0, 0, 0.2], size: 14, bold: false }];
  const [group] = drawnOf({ image, texts, size: { width: 10, height: 10 } }).low;
  assert.equal(group.fg, '#cccccc');
});

test('steadyOf keeps only text that stayed in place with the same colour', () => {
  const one = { text: 'a', x: 1, y: 1, fg: [1, 2, 3, 1] };
  const moved = { text: 'b', x: 1, y: 1, fg: [1, 2, 3, 1] };
  const fading = { text: 'c', x: 5, y: 5, fg: [1, 2, 3, 0.5] };
  const again = [one, { ...moved, y: 9 }, { ...fading, fg: [1, 2, 3, 0.9] }];
  assert.deepEqual(steadyOf([one, moved, fading], again), [one]);
});
