import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const S = 'C:/Users/Khalil/AppData/Local/Temp/claude/s/483015285556/scratchpad';
export const SETS = { A: `${S}/held`, B: `${S}/heldB`, C: `${S}/heldC` };

const fullOf = (clone) => {
  const url = execFileSync('git', ['-C', clone, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  return url.replace(/\.git$/u, '').split('/').slice(-2).join('/');
};

export const sha = (full, seed = 'delamain-2026-12-17') => createHash('sha256').update(`${full}${seed}`).digest('hex');

export function heldRepos() {
  const out = [];
  for (const [set, data] of Object.entries(SETS)) {
    for (const repo of readdirSync(path.join(data, 'clones'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
      out.push({ set, data, repo, full: fullOf(path.join(data, 'clones', repo)) });
    }
  }
  return out.sort((a, b) => sha(a.full).localeCompare(sha(b.full)));
}

export function spent(axes, match) {
  let total = 0;
  for (const data of Object.values(SETS)) {
    for (const axis of axes) {
      const dir = path.join(data, 'runs', axis);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir)) {
        if (match(f)) total += Number(JSON.parse(readFileSync(path.join(dir, f), 'utf8')).costUsd ?? 0);
      }
    }
  }
  return total;
}
