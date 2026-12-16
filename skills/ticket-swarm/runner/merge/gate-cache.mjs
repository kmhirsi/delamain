import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../run-files/proc.mjs';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'gate-cache.jsonl');

export function treeOf(cwd) {
  const tree = git(cwd, 'rev-parse', 'HEAD^{tree}').trim();
  const dirty = git(cwd, 'status', '--porcelain').trim() !== '';
  return dirty ? `${tree}+dirty` : tree;
}

export function cacheKey(tree, line) {
  return createHash('sha1').update(`${tree}\n${line}`).digest('hex');
}

function parse(root) {
  const file = fileOf(root);
  if (!existsSync(file)) {
    return { entries: [], bad: false };
  }
  let bad = false;
  const entries = [];
  try {
    for (const l of readFileSync(file, 'utf8').split('\n')) {
      if (!l.trim()) {
        continue;
      }
      try {
        const e = JSON.parse(l);
        if (e && typeof e.key === 'string' && typeof e.t === 'number') {
          entries.push(e);
        } else {
          bad = true;
        }
      } catch {
        bad = true;
      }
    }
  } catch {
    bad = true;
  }
  return { entries, bad };
}

export function readCache(root, { now = Date.now() } = {}) {
  const { entries, bad } = parse(root);
  const live = entries.filter((e) => now - e.t < MAX_AGE_MS);
  if (bad || live.length !== entries.length) {
    try {
      writeFileSync(fileOf(root), live.map((e) => `${JSON.stringify(e)}\n`).join(''));
    } catch {}
  }
  return live;
}

export function rememberPass(root, { key, cmd, tree, ticket = null, now = Date.now() }) {
  try {
    mkdirSync(path.dirname(fileOf(root)), { recursive: true });
    appendFileSync(fileOf(root), `${JSON.stringify({ key, cmd, tree, ticket, t: now })}\n`);
  } catch {}
}

export function cached(root, key, { now = Date.now() } = {}) {
  return readCache(root, { now }).find((e) => e.key === key) ?? null;
}
