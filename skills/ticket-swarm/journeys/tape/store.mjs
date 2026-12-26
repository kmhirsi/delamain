import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { appendFile, open, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gunzipSync, gzip } from 'node:zlib';

const gzipped = promisify(gzip);
const LINES = 'tape.jsonl';
const BODIES = 'bodies';
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

export const VERSION = 1;

export const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);

export function keyOf(url, without = []) {
  const { pathname, searchParams } = new URL(url, 'http://tape');
  for (const name of without) {
    searchParams.delete(name);
  }
  searchParams.sort();
  const query = searchParams.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export const pathOf = (url) => new URL(url, 'http://tape').pathname;

export async function readLines(dir) {
  const file = path.join(dir, LINES);
  const lines = [];
  let broken = 0;
  if (!existsSync(file)) {
    return { lines, broken };
  }
  for await (const text of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    if (text === '') {
      continue;
    }
    try {
      lines.push(JSON.parse(text));
    } catch {
      broken += 1;
    }
  }
  return { lines, broken };
}

async function renamed(from, to, tries = 6) {
  try {
    await rename(from, to);
  } catch (error) {
    if (tries <= 1 || !HELD.has(error.code)) {
      throw error;
    }
    await sleep(100);
    await renamed(from, to, tries - 1);
  }
}

async function endsOpen(file) {
  if (!existsSync(file)) {
    return false;
  }
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const { buffer } = await handle.read(Buffer.alloc(1), 0, 1, Math.max(0, size - 1));
    return size > 0 && buffer.toString() !== '\n';
  } finally {
    await handle.close();
  }
}

export async function openStore(dir, { now = Date.now, fail = (error) => console.error(error.message) } = {}) {
  mkdirSync(path.join(dir, BODIES), { recursive: true });
  const file = path.join(dir, LINES);
  const { lines } = await readLines(dir);
  const first = lines.find((line) => line.kind === 'start');
  const began = first ? Date.parse(first.began) : now();
  const known = new Set(
    readdirSync(path.join(dir, BODIES))
      .filter((name) => name.endsWith('.gz'))
      .map((name) => name.slice(0, -'.gz'.length)),
  );
  const cut = await endsOpen(file);
  let work = Promise.resolve();
  let failures = 0;
  const later = (job) => {
    work = work.then(job).catch((error) => {
      failures += 1;
      fail(new Error(`The tape missed a line: ${error.message}`));
    });
  };

  async function keep(bytes) {
    const hash = hashOf(bytes);
    if (!known.has(hash)) {
      const at = path.join(dir, BODIES, `${hash}.gz`);
      await writeFile(`${at}.tmp`, await gzipped(bytes));
      await renamed(`${at}.tmp`, at);
      known.add(hash);
    }
    return hash;
  }

  function add(line, bodies = {}) {
    const t = line.t ?? now() - began;
    later(async () => {
      const hashes = {};
      for await (const [name, bytes] of Object.entries(bodies)) {
        hashes[name] = await keep(bytes);
      }
      await appendFile(file, `${JSON.stringify({ t, ...line, ...hashes })}\n`);
    });
    return t;
  }

  if (cut) {
    later(() => appendFile(file, '\n'));
  }
  add({ kind: 'start', t: now() - began, began: new Date(began).toISOString(), version: VERSION });
  return {
    began,
    earlier: lines,
    add,
    time: () => now() - began,
    failures: () => failures,
    flush: async () => {
      await work;
    },
  };
}

export async function readStore(dir) {
  const { lines, broken } = await readLines(dir);
  const first = lines.find((line) => line.kind === 'start');
  if (!first) {
    throw new Error(`No tape in ${dir}.`);
  }
  if (first.version !== VERSION) {
    throw new Error(`The tape in ${dir} has version ${first.version}, and this player reads ${VERSION}.`);
  }
  const body = (hash) => gunzipSync(readFileSync(path.join(dir, BODIES, `${hash}.gz`)));
  return { began: Date.parse(first.began), lines: lines.toSorted((a, b) => a.t - b.t), broken, body };
}
