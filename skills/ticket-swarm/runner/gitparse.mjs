// Reads git output. The runner and the Web UI share it.
import path from 'node:path';

/**
 * @typedef {{ name: string, branch: string, sha: string, subject: string, dirtyFiles: number, added: number,
 *   deleted: number, wipRef: string | null, total?: { added: number, deleted: number } }} Worktree
 */

/** The files, added lines and deleted lines of `git diff --numstat` output. A binary file adds no line. */
export function diffTotals(text) {
  const totals = { dirtyFiles: 0, added: 0, deleted: 0 };
  for (const row of text.split(/\r?\n/u).filter(Boolean)) {
    const [added, deleted] = row.split('\t');
    totals.dirtyFiles += 1;
    totals.added += Number(added) || 0;
    totals.deleted += Number(deleted) || 0;
  }
  return totals;
}

/**
 * The worktrees of `git worktree list --porcelain`. `numstat` holds the `git diff --numstat` output of each
 * worktree, by its path or its folder name. The subject and the wip ref are empty: git names them elsewhere.
 * @param {string} porcelain
 * @param {Record<string, string>} numstat
 * @returns {Worktree[]}
 */
export function parseWorktrees(porcelain, numstat) {
  return porcelain.split(/\r?\n\r?\n/u).flatMap((block) => {
    const lines = block.split(/\r?\n/u);
    const value = (key) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1) ?? '';
    const dir = value('worktree');
    if (!dir || lines.includes('bare')) {
      return [];
    }
    const name = path.posix.basename(dir.replaceAll('\\', '/'));
    return [
      {
        name,
        branch: value('branch').replace(/^refs\/heads\//u, ''),
        sha: value('HEAD'),
        subject: '',
        ...diffTotals(numstat[dir] ?? numstat[name] ?? ''),
        wipRef: null,
      },
    ];
  });
}
