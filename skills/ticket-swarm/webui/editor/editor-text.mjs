import { createHash } from 'node:crypto';
import { diffLines } from '../v2/views/editor/line-diff.mjs';

const BREAK = /\r\n|\n|\r/gu;
const NAMES = { '\r\n': 'CRLF', '\n': 'LF', '\r': 'CR' };
const SNIFF = 8000;
const BOMS = [
  { encoding: 'utf-8', bytes: [0xef, 0xbb, 0xbf] },
  { encoding: 'utf-16le', bytes: [0xff, 0xfe] },
  { encoding: 'utf-16be', bytes: [0xfe, 0xff] },
];

export const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

const westernChars = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i));
const westernBytes = new Map([...westernChars].map((char, i) => [char, i]));

export class EncodingError extends Error {
  constructor(char) {
    super(`This file is written in the Western encoding, which has no “${char}”.`);
    this.name = 'EncodingError';
    this.status = 422;
  }
}

function strictUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

const swapped = (bytes) => Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2))).swap16();

export function decode(bytes) {
  const bom = BOMS.find((one) => one.bytes.every((byte, i) => bytes[i] === byte));
  if (bom && bom.encoding !== 'utf-8') {
    const body = bytes.subarray(2);
    return {
      text: (bom.encoding === 'utf-16le' ? Buffer.from(body) : swapped(body)).toString('utf16le'),
      encoding: bom.encoding,
      bom: true,
    };
  }
  if (bytes.subarray(0, SNIFF).includes(0)) {
    return null;
  }
  const text = strictUtf8(bom ? bytes.subarray(3) : bytes);
  if (text !== null) {
    return { text, encoding: 'utf-8', bom: Boolean(bom) };
  }
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252', bom: false };
}

function western(text) {
  return Buffer.from(
    Array.from(text, (char) => {
      const byte = westernBytes.get(char);
      if (byte === undefined) {
        throw new EncodingError(char);
      }
      return byte;
    }),
  );
}

export function encode(text, { encoding, bom }) {
  if (encoding === 'windows-1252') {
    return western(text);
  }
  const mark = bom ? Buffer.from(BOMS.find((one) => one.encoding === encoding).bytes) : Buffer.alloc(0);
  if (encoding === 'utf-8') {
    return Buffer.concat([mark, Buffer.from(text, 'utf8')]);
  }
  const body = Buffer.from(text, 'utf16le');
  return Buffer.concat([mark, encoding === 'utf-16be' ? body.swap16() : body]);
}

export function endsOf(text) {
  const counts = new Map();
  for (const [end] of text.matchAll(BREAK)) {
    counts.set(end, (counts.get(end) ?? 0) + 1);
  }
  const [most] = [...counts].toSorted((a, b) => b[1] - a[1]);
  return { eol: most?.[0] ?? '\n', name: NAMES[most?.[0] ?? '\n'], mixed: counts.size > 1 };
}

export const plainOf = (text) => text.replaceAll(BREAK, '\n');

function linesWithEnds(text) {
  const lines = [];
  let at = 0;
  for (const match of text.matchAll(BREAK)) {
    lines.push({ text: text.slice(at, match.index), end: match[0] });
    at = match.index + match[0].length;
  }
  return [...lines, { text: text.slice(at), end: '' }];
}

export function withEndsOf(plain, before) {
  const { eol, mixed } = endsOf(before);
  if (!mixed) {
    return eol === '\n' ? plain : plain.replaceAll('\n', eol);
  }
  const old = linesWithEnds(before);
  const next = plain.split('\n');
  const hunks = diffLines(
    old.map((line) => line.text),
    next,
  );
  const ends = next.map(() => eol);
  let from = 0;
  let at = 0;
  for (const hunk of [...hunks, { from: old.length, to: old.length, at: next.length, until: next.length }]) {
    for (; at < hunk.at; at++, from++) {
      ends[at] = old[from].end || eol;
    }
    for (; at < hunk.until && from < hunk.to; at++, from++) {
      ends[at] = old[from].end || eol;
    }
    from = hunk.to;
    at = hunk.until;
  }
  return next.map((line, i) => (i === next.length - 1 ? line : `${line}${ends[i]}`)).join('');
}
