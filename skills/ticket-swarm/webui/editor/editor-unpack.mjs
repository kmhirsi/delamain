import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, inflateRaw } from 'node:zlib';

const BLOCK = 512;
const OUT_MAX = 1024 * 1024 * 1024;
const ZIP_END = 0x06054b50;
const ZIP_ROW = 0x02014b50;
const DEFLATED = 8;
const RUNS = 0o111;
const LINK = 0o120000;
const KIND = 0o170000;
const unzipped = promisify(gunzip);
const inflated = promisify(inflateRaw);

const words = (bytes) => {
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end === -1 ? bytes.length : end).toString('utf8');
};
const octal = (bytes) => Number.parseInt(words(bytes).trim() || '0', 8);

const longOf = (body) => /(?:^|\n)\d+ path=(?<name>[^\n]*)\n/u.exec(body.toString('utf8'))?.groups.name ?? null;

export function* tarRows(bytes) {
  let long = null;
  for (let at = 0; at + BLOCK <= bytes.length;) {
    const head = bytes.subarray(at, at + BLOCK);
    if (head[0] === 0) {
      return;
    }
    const size = octal(head.subarray(124, 136));
    const type = String.fromCodePoint(head[156]);
    const body = bytes.subarray(at + BLOCK, at + BLOCK + size);
    if (body.length < size) {
      throw new Error('The archive ends too early.');
    }
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'x') {
      long = longOf(body);
    } else if (type === 'L') {
      long = words(body);
    } else {
      const before = words(head.subarray(257, 263)) === 'ustar' ? words(head.subarray(345, 500)) : '';
      const name = long ?? (before ? `${before}/${words(head.subarray(0, 100))}` : words(head.subarray(0, 100)));
      long = null;
      if (type === '0' || type === '\0') {
        yield { name, body, runs: (octal(head.subarray(100, 108)) & RUNS) !== 0 };
      }
    }
  }
}

export function* zipRows(bytes) {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== ZIP_END) {
    end -= 1;
  }
  if (end < 0) {
    throw new Error('The archive is not a zip file.');
  }
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (bytes.readUInt32LE(at) !== ZIP_ROW) {
      throw new Error('The archive is damaged.');
    }
    const method = bytes.readUInt16LE(at + 10);
    const size = bytes.readUInt32LE(at + 20);
    const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
    const name = bytes.subarray(at + 46, nameEnd).toString('utf8');
    const mode = bytes.readUInt32LE(at + 38) >>> 16;
    const start = bytes.readUInt32LE(at + 42);
    const from = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28);
    const packed = bytes.subarray(from, from + size);
    if (!name.endsWith('/') && (mode & KIND) !== LINK) {
      yield { name, body: packed, packed: method === DEFLATED, runs: (mode & RUNS) !== 0 };
    }
    at = nameEnd + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
}

export function placeOf(dir, name, strip) {
  const steps = name.split(/[\\/]/u).filter((step) => step !== '' && step !== '.');
  if (/^(?:[\\/]|[A-Za-z]:)/u.test(name) || steps.some((step) => step === '..' || step.includes(':'))) {
    throw new Error('The archive holds a file with a path that leads out of its folder.');
  }
  const kept = steps.slice(strip);
  return kept.length > 0 ? path.join(dir, ...kept) : null;
}

async function put(file, body, runs) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  if (runs && process.platform !== 'win32') {
    await chmod(file, 0o755);
  }
}

export async function unpack(bytes, { kind, dir, name, strip = 0, only = null }) {
  if (kind === 'file' || kind === 'gz') {
    await put(path.join(dir, name), kind === 'gz' ? await unzipped(bytes, { maxOutputLength: OUT_MAX }) : bytes, true);
    return;
  }
  const rows = kind === 'zip' ? zipRows(bytes) : tarRows(await unzipped(bytes, { maxOutputLength: OUT_MAX }));
  for await (const row of rows) {
    const wanted = !only || row.name.startsWith(only);
    const file = wanted ? placeOf(dir, row.name, strip) : null;
    if (file) {
      const body = row.packed ? await inflated(row.body, { maxOutputLength: OUT_MAX }) : row.body;
      await put(file, body, row.runs);
    }
  }
}
