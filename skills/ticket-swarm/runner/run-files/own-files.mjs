import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const OWN_FILES = [
  '.claude/swarm/',
  '.claude/journeys/',
  '.claude/journeys.out',
  '.claude/journeys-runs.json',
  '.claude/design-spec-runs.json',
];

function excludeOf(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--show-prefix', '--git-path', 'info/exclude'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) {
    return null;
  }
  const [prefix, exclude] = r.stdout.split(/\r?\n/u);
  return { prefix, file: path.resolve(root, exclude) };
}

export function ignoreOwnFiles(root, paths = OWN_FILES) {
  const where = excludeOf(root);
  if (!where) {
    return [];
  }
  const existing = existsSync(where.file) ? readFileSync(where.file, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/u).map((line) => line.trim()));
  const missing = paths.map((one) => `/${where.prefix}${one}`).filter((line) => !lines.has(line));
  if (missing.length > 0) {
    mkdirSync(path.dirname(where.file), { recursive: true });
    const start = existing && !existing.endsWith('\n') ? '\n' : '';
    appendFileSync(where.file, `${start}${missing.join('\n')}\n`);
  }
  return missing;
}

export function forgetIgnored(root, paths) {
  const where = excludeOf(root);
  if (!where || !existsSync(where.file)) {
    return;
  }
  const ours = new Set(paths.map((one) => `/${where.prefix}${one}`));
  const lines = readFileSync(where.file, 'utf8').split('\n');
  const left = lines.filter((line) => !ours.has(line.trim()));
  if (left.length < lines.length) {
    writeFileSync(where.file, left.join('\n'));
  }
}
