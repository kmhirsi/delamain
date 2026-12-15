// How fresh the capture of the journeys is, in words: the warning of the Design view and of a plan session when
// commits since the capture changed the code of the places it shows. Reads `freshness` and `capture` of
// `GET /journeys/status` (`journeys-fresh.mjs` on the server); pure, so the views and the tests share it.

/** The short form of a commit. */
export const short = (sha) => (sha ? String(sha).slice(0, 8) : '');

/** `n` and the word, with an s past one. */
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Names in a sentence: "A", "A and B", "A, B and C". */
export function andList(names, most = Infinity) {
  const all = [...names];
  if (all.length > most) return `${all.slice(0, most).join(', ')} and ${all.length - most} more`;
  return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}

/** The most places a warning names; past that it counts the rest. */
export const NAMED = 5;

/** The day of a time, such as "13 Dec". */
export const dayOf = (at) => (at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/** How long ago `at` was, from `now`: "just now", "12 minutes ago", "3 hours ago", "2 days ago". */
export function agoOf(at, now = Date.now()) {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60000);
  if (!(minutes >= 1)) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${plural(hours, 'hour')} ago` : `${plural(Math.floor(hours / 24), 'day')} ago`;
}

/** The places of a capture with commits since it, most changed first. */
export const staleOf = (freshness) => (freshness?.places ?? []).filter((one) => one.commits > 0);

/**
 * What the capture is now: `none` with no report, `running` while a capture runs, `unknown` when its age cannot be
 * told (a capture from before the stamps, or of a commit git cannot read), `stale` with commits since it that
 * changed a place, else `fresh`.
 */
export function freshMode(status) {
  if (!status?.report) return status?.running ? 'running' : 'none';
  if (status.running) return 'running';
  const fresh = status.freshness;
  if (!fresh?.stamp || fresh.commitsSince === null || fresh.commitsSince === undefined) return 'unknown';
  return staleOf(fresh).length > 0 ? 'stale' : 'fresh';
}

/** What a warning closed by hand is closed for: this capture and this HEAD; either new brings it back. */
export const hideKey = (freshness) =>
  `${freshness?.stamp?.commit ?? ''}|${freshness?.head ?? ''}|${freshness?.at ?? ''}`;

/** The stale places a capture that runs is taking again: those its stories go through, or all with no stories. */
export function redoneOf(freshness, capture) {
  const stale = staleOf(freshness);
  if (!capture) return new Set();
  const stories = capture.stories ?? [];
  return new Set(
    stale.filter((one) => stories.length === 0 || one.stories.some((id) => stories.includes(id))).map((one) => one.id),
  );
}

/** The line of a capture that runs: what it takes, why, and how far it got. `total` counts the stories of the map. */
export function runningLine(capture, total) {
  const stories = capture?.stories ?? [];
  const what =
    stories.length > 0
      ? `Re-capturing ${plural(stories.length, 'story', 'stories')}${capture.parent ? ` after #${capture.parent} landed` : ''}…`
      : 'Capturing every story…';
  const of = stories.length > 0 ? stories.length : total;
  const done = capture?.n > 0 ? ` ${Math.min(capture.n, of || capture.n)}${of ? ` of ${of}` : ''}` : '';
  return { what, how: done ? `${done.trim()}${capture.story ? ` · ${capture.story}` : ''}` : '' };
}

/** The folder of the code of a view, from the repo root: `views/plan/` of `skills/…/webui/v2/views/plan/`. */
export const folderLabel = (folder) => folder.replace(/^.*webui\/v2\//, '');

/** The order of the kinds of place in a warning: the views a person knows first, then panels and dialogs, then tabs. */
const RANK = { view: 0, panel: 1, dialog: 1 };

/** The places that changed since a capture, views first and then by the commits that changed them. */
export function staleRanked(freshness, kindOf = () => 'view') {
  const rank = (one) => RANK[kindOf(one.id)] ?? 2;
  return staleOf(freshness).toSorted((a, b) => rank(a) - rank(b) || b.commits - a.commits);
}

/**
 * The commits since a capture, its places that changed, and their names, views first and at most `NAMED` of them:
 * the words of the warning.
 */
export function staleWords(freshness, nameOf, kindOf) {
  const stale = staleRanked(freshness, kindOf);
  return {
    commits: plural(freshness.commitsSince, 'commit'),
    count: stale.length,
    names: andList(
      stale.map((one) => nameOf(one.id)),
      NAMED,
    ),
    day: dayOf(freshness.stamp.at),
    at: short(freshness.stamp.commit),
  };
}
