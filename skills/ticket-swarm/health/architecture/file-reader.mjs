import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const LANES = 256;
const TRIES = 6;
const WAIT_MS = 50;
const SILENT_MS = 120e3;
const BINARY_PROBE = 8000;
const NEWLINE = 10;
const GONE = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'ELOOP']);
const FULL = new Set(['EMFILE', 'ENFILE']);
const LINK_MODE = '120000';
const BLOB_MODES = new Set(['100644', '100755', '100664', LINK_MODE]);

const isBinary = (bytes) => bytes.subarray(0, BINARY_PROBE).includes(0);

function linesIn(bytes) {
  let count = 0;
  for (let at = bytes.indexOf(NEWLINE); at >= 0; at = bytes.indexOf(NEWLINE, at + 1)) {
    count += 1;
  }
  return count + (bytes.length > 0 && bytes.at(-1) !== NEWLINE ? 1 : 0);
}

function contentOf(bytes, binaryText = false) {
  const binary = isBinary(bytes);
  return binary && !binaryText ? { binary } : { text: bytes.toString('utf8'), lines: linesIn(bytes), binary };
}

async function readOnDisk(file, read, tries = TRIES) {
  try {
    return contentOf(await read(file));
  } catch (error) {
    if (GONE.has(error.code)) {
      return { gone: true };
    }
    if (!FULL.has(error.code) || tries <= 1) {
      return { failed: error.code ?? error.message };
    }
    await wait(WAIT_MS * (TRIES - tries + 1));
    return readOnDisk(file, read, tries - 1);
  }
}

export async function filesOnDisk(root, names, { read = readFile, lanes = LANES } = {}) {
  const out = Array.from({ length: names.length });
  const queue = names.entries();
  const lane = async () => {
    for await (const [at, name] of queue) {
      out[at] = await readOnDisk(path.join(root, name), read);
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, names.length) }, lane));
  return out;
}

function blobSplitter(ids, take) {
  let at = 0;
  let head = [];
  let body = null;
  let filled = 0;
  const begin = (line) => {
    const size = /^\S+ blob (\d+)$/u.exec(line)?.[1];
    if (size === undefined) {
      at += 1;
      return;
    }
    body = Buffer.allocUnsafe(Number(size) + 1);
    filled = 0;
  };
  return (chunk) => {
    let from = 0;
    while (from < chunk.length && at < ids.length) {
      if (body) {
        const copied = chunk.copy(body, filled, from);
        filled += copied;
        from += copied;
        if (filled === body.length) {
          take(ids[at], body.subarray(0, -1));
          body = null;
          at += 1;
        }
        continue;
      }
      const end = chunk.indexOf(NEWLINE, from);
      head.push(chunk.subarray(from, end < 0 ? chunk.length : end));
      from = end < 0 ? chunk.length : end + 1;
      if (end >= 0) {
        begin(Buffer.concat(head).toString('utf8'));
        head = [];
      }
    }
  };
}

function streamBlobs(root, ids, take) {
  return new Promise((resolve) => {
    const child = spawn('git', ['-C', root, 'cat-file', '--batch'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const silent = setTimeout(() => child.kill(), SILENT_MS);
    const split = blobSplitter(ids, take);
    child.stdout.on('data', (chunk) => {
      silent.refresh();
      split(chunk);
    });
    const done = () => {
      clearTimeout(silent);
      resolve();
    };
    child.on('error', done);
    child.on('close', done);
    child.stdin.on('error', () => {});
    child.stdin.end(`${ids.join('\n')}\n`);
  });
}

function entriesOf(listed) {
  const entries = new Map();
  for (const line of listed.split('\0')) {
    const found = /^(?<mode>\d+) \w+ (?<id>[\da-f]+)\t(?<file>[^]+)$/u.exec(line)?.groups;
    if (found) {
      entries.set(found.file, found);
    }
  }
  return entries;
}

export async function filesAtCommit(root, files, listed, { binaryText = false } = {}) {
  const entries = entriesOf(listed);
  const wanted = files.filter((file) => BLOB_MODES.has(entries.get(file)?.mode));
  const contents = new Map();
  if (wanted.length > 0) {
    const ids = [...new Set(wanted.map((file) => entries.get(file).id))];
    await streamBlobs(root, ids, (id, bytes) => contents.set(id, contentOf(bytes, binaryText)));
  }
  return files.map((file) => {
    const entry = entries.get(file);
    if (entry && !BLOB_MODES.has(entry.mode)) {
      return { gone: true };
    }
    const content = contents.get(entry?.id);
    return content ? { ...content, link: entry.mode === LINK_MODE } : { failed: 'git' };
  });
}
