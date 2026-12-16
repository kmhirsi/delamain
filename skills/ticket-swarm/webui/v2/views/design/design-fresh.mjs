export const short = (sha) => (sha ? String(sha).slice(0, 8) : '');

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function andList(names, most = Infinity) {
  const all = [...names];
  if (all.length > most) return `${all.slice(0, most).join(', ')} and ${all.length - most} more`;
  return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}

export const NAMED = 5;

export const dayOf = (at) => (at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

export function agoOf(at, now = Date.now()) {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60000);
  if (!(minutes >= 1)) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${plural(hours, 'hour')} ago` : `${plural(Math.floor(hours / 24), 'day')} ago`;
}

export const staleOf = (freshness) => (freshness?.places ?? []).filter((one) => one.commits > 0);

export function freshMode(status) {
  if (!status?.report) return status?.running ? 'running' : 'none';
  if (status.running) return 'running';
  const fresh = status.freshness;
  if (!fresh?.stamp || fresh.commitsSince === null || fresh.commitsSince === undefined) return 'unknown';
  return staleOf(fresh).length > 0 ? 'stale' : 'fresh';
}

export const hideKey = (freshness) =>
  `${freshness?.stamp?.commit ?? ''}|${freshness?.head ?? ''}|${freshness?.at ?? ''}`;

export function redoneOf(freshness, capture) {
  const stale = staleOf(freshness);
  if (!capture) return new Set();
  const stories = capture.stories ?? [];
  return new Set(
    stale.filter((one) => stories.length === 0 || one.stories.some((id) => stories.includes(id))).map((one) => one.id),
  );
}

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

export const folderLabel = (folder) => folder.replace(/^.*webui\/v2\//, '');

const RANK = { view: 0, panel: 1, dialog: 1 };

export function staleRanked(freshness, kindOf = () => 'view') {
  const rank = (one) => RANK[kindOf(one.id)] ?? 2;
  return staleOf(freshness).toSorted((a, b) => rank(a) - rank(b) || b.commits - a.commits);
}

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
