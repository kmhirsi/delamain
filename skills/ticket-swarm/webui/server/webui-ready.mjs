export const SOURCES = ['worktrees', 'closed', 'branches', 'features', 'stale', 'board', 'health'];

const RUNS = ['worktrees', 'closed', 'branches', 'features'];
const NEEDS = { home: RUNS, map: RUNS, feature: RUNS };
const ALL = SOURCES.filter((s) => s !== 'health');

export function readyFor(view, readState) {
  const sources = readState?.sources;
  if (!sources) {
    return false;
  }
  return (NEEDS[view] ?? ALL).every((s) => sources[s] === true);
}

export const viewReady = (view, webui) => Boolean(webui?.ready) || readyFor(view, webui?.read);

export const sourceRead = (source, readState) => readState?.sources?.[source] === true;

export function sourcesOf(cache, parent, board) {
  return {
    worktrees: cache.worktrees() !== null,
    closed: cache.closed.items() !== null,
    branches: cache.branches.items() !== null,
    features: cache.features.items() !== null,
    stale: cache.stale.items() !== null,
    board: parent === null || Boolean(board && !board.pending),
    health: cache.health.items() !== null,
  };
}
