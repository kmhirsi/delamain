// Which read sources a view needs before it shows. The server sends the read state of each source in
// `webui.read.sources`; the page imports this module as `/server/webui-ready.mjs`. A source a view does not need shows a
// placeholder of its own while it is pending.

/** Every source the server reads, in `webui.read.sources`: true once read, false while pending. */
export const SOURCES = ['worktrees', 'closed', 'branches', 'features', 'stale', 'board', 'health'];

// The runs come from the worktrees, the features from the board list; `closed` and `branches` tell an open
// feature or run from a shipped one, so without them a view would show wrong data. Stale, the parent board and
// health only refine sections, which wait on their own.
const RUNS = ['worktrees', 'closed', 'branches', 'features'];
const NEEDS = { home: RUNS, map: RUNS, feature: RUNS };
// Any other view, and the whole model (`webui.ready`), waits for every source but health: health is never needed.
const ALL = SOURCES.filter((s) => s !== 'health');

/**
 * True when every source that `view` needs is read in `readState` (`webui.read`). An unknown or null view needs
 * every source but health.
 * @param {string | null} view
 * @param {{ sources?: Record<string, boolean> } | null | undefined} readState
 */
export function readyFor(view, readState) {
  const sources = readState?.sources;
  if (!sources) {
    return false;
  }
  return (NEEDS[view] ?? ALL).every((s) => sources[s] === true);
}

/** True when the page of `view` may show: the whole model is ready, or the sources of `view` are read. */
export const viewReady = (view, webui) => Boolean(webui?.ready) || readyFor(view, webui?.read);

/** True while `source` is read in `readState`; false while it is pending or unknown. */
export const sourceRead = (source, readState) => readState?.sources?.[source] === true;

/**
 * The read state of each source of `cache`: `board` is the board of `parent`, read or failed, or none for no parent.
 * @returns {Record<string, boolean>}
 */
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
