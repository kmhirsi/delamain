import {
  existsSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
  lstatSync,
  unlinkSync,
  rmdirSync,
  readlinkSync,
  readdirSync,
} from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { realDir } from '../files.mjs';
import { sh, git, gitOk } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { dropTree } from '../../private/sync.mjs';

export function depsHash(share, p) {
  const h = createHash('sha256');
  for (const k of share.keys) {
    const f = path.join(p, k);
    h.update(`${k}\0`);
    if (existsSync(f)) {
      h.update(readFileSync(f));
    }
    h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}
export const depsDir = (root, h) => path.join(root, '.claude', 'worktrees', `deps-${h}`);
export const depsMarker = (p) => path.join(git(p, 'rev-parse', '--absolute-git-dir'), 'swarm-deps');
export function isLink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
export function linkedDeps(share, p) {
  return share.dirs
    .map((d) => path.join(p, d))
    .filter((d) => isLink(d))
    .map((d) => /[/\\]deps-(?<hash>[0-9a-f]+)[/\\]/u.exec(readlinkSync(d))?.groups.hash)
    .filter(Boolean);
}
export function removeDir(p) {
  if (isLink(p)) {
    try {
      unlinkSync(p);
    } catch {
      rmdirSync(p);
    }
  } else if (existsSync(p)) {
    rmSync(p, { recursive: true, force: true });
  }
}
export function unlinkDeps(share, p) {
  for (const d of share?.dirs ?? []) {
    if (isLink(path.join(p, d))) {
      removeDir(path.join(p, d));
    }
  }
}
export function removeWorktree(root, share, p) {
  if (!existsSync(p)) {
    return true;
  }
  try {
    dropTree(root, p);
  } catch {
    return false;
  }
  unlinkDeps(share, p);
  if (!gitOk(root, 'worktree', 'remove', '--force', p)) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {}
  }
  return !existsSync(p);
}
function usedDeps(cfg, wtDir, names) {
  const share = cfg.swarm.shareDeps;
  const keep = new Set([depsHash(share, cfg.root), ...linkedDeps(share, cfg.root)]);
  for (const d of names.filter((x) => !x.startsWith('deps-'))) {
    try {
      const m = readFileSync(depsMarker(path.join(wtDir, d)), 'utf8').split(' ');
      if (m[0] === 'shared') {
        keep.add(m[1]);
      }
    } catch {}
  }
  return keep;
}

export function gcDeps(cfg, dry) {
  const { root } = cfg;
  const wtDir = path.join(root, '.claude', 'worktrees');
  if (!existsSync(wtDir)) {
    return [];
  }
  const names = readdirSync(wtDir);
  const keep = usedDeps(cfg, wtDir, names);
  const out = [];
  for (const d of names.filter((x) => /^deps-[0-9a-f]+$/u.test(x))) {
    if (keep.has(d.slice(5)) || existsSync(path.join(wtDir, `${d}.lock`))) {
      continue;
    }
    const p = path.join(wtDir, d);
    if (dry) {
      out.push(`would remove shared deps ${d.slice(5)}`);
    } else {
      out.push(removeWorktree(root, null, p) ? `removed shared deps ${d.slice(5)}` : `could not remove ${p} (in use)`);
    }
  }
  if (!dry) {
    gitOk(root, 'worktree', 'prune');
  }
  return out;
}

export async function takeLock(file) {
  for await (const _ of loopWhile()) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return;
    } catch {
      try {
        if (Date.now() - statSync(file).mtimeMs > 30 * 60e3) {
          rmSync(file, { force: true });
        }
      } catch {}
      await sleep(2000);
    }
  }
}

export async function privateDeps(cfg) {
  const share = cfg.swarm?.shareDeps;
  if (!share || !cfg.swarm.install) {
    console.log('shareDeps is off: run the install command yourself.');
    return;
  }
  const p = path.resolve(git(process.cwd(), 'rev-parse', '--show-toplevel'));
  if (path.relative(realDir(p), realDir(cfg.root)) === '') {
    throw new Error('deps runs only in a swarm worktree');
  }
  unlinkDeps(share, p);
  const r = await sh(cfg.swarm.install, [], { cwd: p, shell: true, timeoutMs: 20 * 60e3 });
  process.stdout.write(r.out.slice(-2000));
  if (r.code !== 0) {
    throw new Error(`install failed: ${r.err.slice(-500)}`);
  }
  writeFileSync(depsMarker(p), `private ${depsHash(share, p)}`);
  console.log('private install done');
}
