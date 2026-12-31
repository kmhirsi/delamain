import { existsSync, readdirSync } from 'node:fs';
import { lstat, readdir, statfs } from 'node:fs/promises';
import path from 'node:path';
import { inTurn } from './git-run.mjs';

const AT_ONCE = 32;
const MB = 1024 * 1024;

export async function sizeOf(root, { skip = new Set() } = {}) {
  let bytes = 0;
  let links = 0;
  const queue = [root];
  const step = async () => {
    const dir = queue.pop();
    if (dir === undefined) {
      return;
    }
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        links += 1;
      } else if (entry.isDirectory()) {
        if (!skip.has(full)) {
          queue.push(full);
        }
      } else {
        files.push(full);
      }
    }
    const stats = await Promise.all(files.map(async (file) => lstat(file).catch(() => null)));
    for (const one of stats) {
      bytes += one?.size ?? 0;
    }
  };
  const round = async () => {
    if (queue.length > 0) {
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, step));
      await round();
    }
  };
  await round();
  return { mb: bytes / MB, links };
}

const state = new Map();

const sharedIn = (main) => {
  const dir = path.join(main, '.claude', 'worktrees');
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => /^deps-[0-9a-f]+$/u.test(name))
        .map((name) => path.join(dir, name))
    : [];
};

async function measure(one, { main, places }) {
  const skip = new Set(places.filter((x) => x.path !== main).map((x) => x.path));
  const shared = sharedIn(main);
  for (const dir of shared) {
    skip.add(dir);
  }
  const live = places.filter((x) => !x.gone);
  await inTurn(live, async ({ id, path: dir }) => {
    one.sizes[id] = await sizeOf(dir, { skip: new Set([...skip].filter((x) => x !== dir)) });
  });
  const parts = await inTurn(shared, async (dir) => sizeOf(dir));
  one.shared = { n: shared.length, mb: parts.reduce((sum, x) => sum + x.mb, 0) };
  one.at = Date.now();
}

async function room(dir) {
  try {
    const { bavail, blocks, bsize } = await statfs(dir);
    return { free: (bavail * bsize) / MB, total: (blocks * bsize) / MB };
  } catch {
    return { free: null, total: null };
  }
}

export async function diskOf({ main, places, again = false, wait = false }) {
  if (!state.has(main)) {
    state.set(main, { sizes: {}, shared: { n: 0, mb: 0 }, at: null, doing: null });
  }
  const one = state.get(main);
  const fresh = places.some((x) => !x.gone && !one.sizes[x.id]);
  if (!one.doing && (again || one.at === null || fresh)) {
    one.doing = measure(one, { main, places }).finally(() => {
      one.doing = null;
    });
    one.doing.catch(() => {});
  }
  if (wait) {
    await one.doing;
  }
  const { free, total } = await room(main);
  return { free, total, sizes: { ...one.sizes }, shared: one.shared, at: one.at, measuring: one.doing !== null };
}
