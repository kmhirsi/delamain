import path from 'node:path';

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
