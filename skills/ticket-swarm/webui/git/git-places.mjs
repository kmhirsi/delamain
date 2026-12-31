import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { realDir } from '../../runner/interface-files.mjs';
import { readRepos } from '../home/webui-repos.mjs';
import { limited, line, read, refuse, rows } from './git-run.mjs';
import { heldBases, liveOf, lockOf, swarmOf } from './git-live.mjs';

const OTHERS_MAX = 12;
const VIEW_TREES = path.join(tmpdir(), 'delamain-trees');
const TOOLS = [
  [/[/\\]\.claude[/\\]worktrees[/\\]/u, 'Claude Code'],
  [/[/\\]\.codex[/\\]/u, 'Codex'],
  [/[/\\]\.cursor[/\\]/u, 'Cursor'],
  [/[/\\]conductor[/\\]/iu, 'Conductor'],
  [/[/\\]\.gemini[/\\]|antigravity/iu, 'Antigravity'],
];

const same = (a, b) => path.relative(realDir(a), realDir(b)) === '';
const under = (dir, folder) => {
  const from = path.relative(realDir(folder), realDir(dir));
  return from !== '' && !from.startsWith('..') && !path.isAbsolute(from);
};

export const idOf = (dir) => createHash('sha1').update(realDir(dir).toLowerCase()).digest('hex').slice(0, 12);

export function parseTrees(text) {
  return text
    .split('\0\0')
    .map((block) => block.split('\0').filter(Boolean))
    .filter((lines) => lines[0]?.startsWith('worktree '))
    .map((lines) => {
      const value = (key) => {
        const found = lines.find((one) => one === key || one.startsWith(`${key} `));
        return found === undefined ? null : found.slice(key.length + 1);
      };
      return {
        path: path.normalize(value('worktree')),
        at: value('HEAD'),
        branch: value('branch')?.replace(/^refs\/heads\//u, '') ?? null,
        lock: value('locked'),
        prunable: value('prunable') !== null,
        bare: value('bare') !== null,
      };
    });
}

const toolOf = (dir) => TOOLS.find(([known]) => known.test(dir))?.[1] ?? null;

async function treesOf(root) {
  const found = parseTrees(await read(root, 'worktree', 'list', '--porcelain', '-z'));
  return found
    .map((one, i) => ({
      id: i === 0 ? 'main' : idOf(one.path),
      kind: i === 0 ? 'main' : 'worktree',
      fam: 'main',
      name: path.basename(one.path),
      path: one.path,
      branch: one.branch,
      at: one.at,
      bare: one.bare,
      gone: one.prunable || !existsSync(one.path),
      lock: lockOf(one.lock),
      tool: i === 0 ? null : toolOf(one.path),
    }))
    .filter((one) => !under(one.path, VIEW_TREES));
}

async function headAt(dir) {
  const [at, branch] = await Promise.all([
    line(dir, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}'),
    line(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD'),
  ]);
  return { at: at || null, branch: branch || null };
}

async function submodulesOf(main) {
  if (main.bare || !existsSync(path.join(main.path, '.gitmodules'))) {
    return [];
  }
  const text = await read(
    main.path,
    'config',
    '-z',
    '-f',
    '.gitmodules',
    '--get-regexp',
    String.raw`^submodule\..*\.path$`,
  );
  const dirs = text
    .split('\0')
    .filter(Boolean)
    .map((one) => one.slice(one.indexOf('\n') + 1))
    .filter((dir) => under(path.resolve(main.path, dir), main.path));
  return (
    await limited(dirs, 4, async (dir) => {
      const full = path.resolve(main.path, dir);
      const pinned = await line(main.path, 'ls-files', '-s', '--', dir);
      const expects = /^160000 (?<sha>[0-9a-f]+)/u.exec(pinned)?.groups.sha ?? null;
      const ready = existsSync(path.join(full, '.git'));
      const id = idOf(full);
      const about = { id, kind: 'submodule', fam: id, name: dir, path: full, parent: 'main', expects, gone: !ready };
      return expects ? { ...about, ...(ready ? await headAt(full) : { at: null, branch: null }) } : null;
    })
  ).filter(Boolean);
}

async function othersOf(home, trees) {
  const known = readRepos(home)
    .map((entry) => path.resolve(entry.root))
    .filter((dir) => !trees.some((one) => same(one.path, dir)) && existsSync(path.join(dir, '.git')))
    .slice(0, OTHERS_MAX);
  return limited(known, 4, async (dir) => {
    const id = idOf(dir);
    return { id, kind: 'other', fam: id, name: path.basename(dir), path: dir, gone: false, ...(await headAt(dir)) };
  });
}

export const NO_REPO = 'This folder is not a git repo.';

export async function placesOf({ root, home }) {
  const trees = await treesOf(root);
  const main = trees[0] ?? refuse(NO_REPO);
  const [subs, others] = await Promise.all([submodulesOf(main), othersOf(home, trees)]);
  const places = [...trees, ...subs, ...others];
  const swarm = swarmOf(main.path);
  const live = liveOf({ root: main.path, home, places, swarm });
  const here = places.find((one) => !one.gone && same(one.path, root)) ?? main;
  return {
    here: here.id,
    main,
    bases: heldBases(swarm),
    places: places.map((one) => Object.assign(one, live.get(one.id))),
  };
}

export async function placeOf(where, id) {
  const all = await placesOf(where);
  const place = all.places.find((one) => one.id === (id ?? all.here));
  return { ...all, place: place ?? refuse('This folder is not in the list any more.') };
}

export async function linkedSubmodules(cwd) {
  return rows(await read(cwd, 'ls-files', '-s')).filter((row) => row.startsWith('160000 ')).length;
}
