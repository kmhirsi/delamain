import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrModules, qrSvg } from './qr.mjs';

const SHORT = {
  text: 'https://delamain.example/alpha',
  version: 3,
  rows: [
    '11111110010011001111001111111',
    '10000010101000111111001000001',
    '10111010011101101010101011101',
    '10111010011001110011101011101',
    '10111010101010100011001011101',
    '10000010010001000111101000001',
    '11111110101010101010101111111',
    '00000000010001101111100000000',
    '10101010000000110111100010010',
    '01101100111100110000111001001',
    '11100010010001000100010110111',
    '01111000011010010111000100010',
    '10111010100110001100111001011',
    '11010001111011011100111001001',
    '11010110110100111010101011011',
    '01011100010101101111000011010',
    '01111111000110110101011001011',
    '00000101110110110000111001101',
    '10010110011101000000000110011',
    '01101101111110010101100001010',
    '10100010010100001100111110000',
    '00000000101011011111100010111',
    '11111110011000111011101011011',
    '10000010001011101100100011011',
    '10111010110000111100111110010',
    '10111010001101110001100110100',
    '10111010111101100011000111001',
    '10000010011111110101101100010',
    '11111110110001101100100110011',
  ],
};
const LONG = {
  text: 'https://delamain.example/' + 'r'.repeat(65),
  version: 6,
  rows: [
    '11111110001100011001101100101001101111111',
    '10000010000010000010001010010110001000001',
    '10111010111001001001000110100011001011101',
    '10111010110001010010111000011100101011101',
    '10111010110100011001100100101001101011101',
    '10000010101011100000010010010000001000001',
    '11111110101010101010101010101010101111111',
    '00000000101000001001010110100011000000000',
    '10111110001011011110001001110100001111100',
    '11010100011010100011110100001011101110101',
    '10011010011110010110000001011110110000000',
    '11011000011110111010110000011011111011011',
    '00001110110110101101001001100101100101110',
    '10011100011100100000111010111001101110001',
    '10010110011100000111000001000110010000100',
    '00010000011010111011110010001011001011011',
    '11010110010010100101101001101100110101110',
    '00100100001000100101111101101001101110001',
    '00000110100000000100010011110110010010100',
    '11010100100011111111011111000011011011011',
    '01010011001110000000110000111010100101110',
    '00000000101000100111111101001011101110011',
    '00100111001000100100010010010000010000100',
    '11110101101011011001011110100001011011011',
    '01010011110101101100001011110100000101111',
    '10001001110010110001110100001011001111001',
    '10100110010110110110000011011110110000000',
    '01110000001100000010010100010011111011011',
    '11011111110000110100101111111101100101110',
    '11001101110110010000011000110001101110001',
    '10100110010010111110100111011110011000100',
    '10110000001000011010010100010011011011011',
    '10001111110000100100101101111100111111110',
    '00000000100011001001101100101101100010001',
    '11111110000101100010001010010101101010100',
    '10000010101010010001000110100111100011011',
    '10111010100101100010111000011000111111110',
    '10111010101010001101100101101110110100000',
    '10111010111100000010011011110000011110100',
    '10000010000010110111011110000011110011010',
    '11111110101110000100101011010101011111100',
  ],
};

const bits = (matrix) => matrix.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));

const BOUNDARY = [
  [1, 1],
  [14, 1],
  [15, 2],
  [26, 2],
  [27, 3],
  [213, 10],
];

void test('the modules of a short address equal the recorded matrix', () => {
  assert.deepEqual(bits(qrModules(SHORT.text)), SHORT.rows);
});

void test('the modules of a 90-character address equal the recorded matrix', () => {
  assert.equal(LONG.text.length, 90);
  assert.deepEqual(bits(qrModules(LONG.text)), LONG.rows);
});

void test('the side is 17 + 4 * version modules, for the smallest version that fits', () => {
  for (const { text, version, rows } of [SHORT, LONG]) {
    const matrix = qrModules(text);
    assert.equal(matrix.length, 17 + 4 * version);
    assert.ok(
      matrix.every((row) => row.length === matrix.length),
      'the matrix is square',
    );
    assert.equal(rows.length, 17 + 4 * version);
  }
});

void test('the smallest version that fits is taken at each size boundary', () => {
  for (const [length, version] of BOUNDARY) {
    assert.equal(qrModules('a'.repeat(length)).length, 17 + 4 * version, length + ' bytes');
  }
});

void test('a text too long for version 10 throws an error that says so', () => {
  assert.throws(() => qrModules('a'.repeat(214)), /too long/i);
});

function element() {
  const kids = [];
  const own = new Map();
  return {
    kids,
    setAttribute: (name, value) => own.set(name, String(value)),
    getAttribute: (name) => own.get(name) ?? null,
    append: (...nodes) => kids.push(...nodes),
    appendChild: (node) => kids.push(node) && node,
    replaceChildren: (...nodes) => kids.splice(0, kids.length, ...nodes),
  };
}

function fakeDom(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: element, createElementNS: element };
  t.after(() => {
    globalThis.document = before;
  });
}

void test('the SVG is an image whose name says what it opens', (t) => {
  fakeDom(t);
  const svg = qrSvg(SHORT.text, 'QR code that opens alpha-repo');
  assert.equal(svg.getAttribute('role'), 'img');
  assert.equal(svg.getAttribute('aria-label'), 'QR code that opens alpha-repo');
});

void test('the SVG name is the label given, not a generic one', (t) => {
  fakeDom(t);
  const svg = qrSvg(LONG.text, 'QR code that opens beta-repo');
  assert.equal(svg.getAttribute('role'), 'img');
  assert.match(svg.getAttribute('aria-label'), /beta-repo/);
});
