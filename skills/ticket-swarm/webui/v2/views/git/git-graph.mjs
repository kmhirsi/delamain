import { S, files, work } from './git-state.mjs';

export const LANES = ['--blue', '--purple', '--tier-2', '--amber', '--tier-3', '--green', '--grey'];

export function reachOf(commits, tip) {
  const at = new Map(commits.map((one) => [one.sha, one]));
  const seen = new Set();
  const next = [tip];
  while (next.length > 0) {
    const sha = next.pop();
    if (at.has(sha) && !seen.has(sha)) {
      seen.add(sha);
      next.push(...at.get(sha).p);
    }
  }
  return seen;
}

const freeLane = (lanes, but = -1) => {
  const at = lanes.findIndex((sha, i) => sha === null && i !== but);
  return at < 0 ? lanes.length : at;
};

export function graphRows(commits) {
  const shown = new Set(commits.map((one) => one.sha));
  const lanes = [];
  const rows = commits.map((c) => {
    const known = lanes.indexOf(c.sha);
    const at = known < 0 ? freeLane(lanes) : known;
    const before = [...lanes];
    lanes.forEach((sha, i) => {
      if (sha === c.sha) {
        lanes[i] = null;
      }
    });
    const down = c.p
      .filter((sha) => shown.has(sha))
      .map((sha, i) => {
        if (i === 0) {
          lanes[at] = sha;
          return at;
        }
        const there = lanes.indexOf(sha);
        const lane = there < 0 ? freeLane(lanes, at) : there;
        while (lanes.length < lane) {
          lanes.push(null);
        }
        lanes[lane] = sha;
        return lane;
      });
    for (let i = 0; i < lanes.length; i += 1) {
      lanes[i] ??= null;
    }
    while (lanes.length > 0 && lanes.at(-1) === null) {
      lanes.pop();
    }
    return { c, at, before, down };
  });
  const wide = Math.max(1, ...rows.map((r) => Math.max(r.at + 1, r.before.length, ...r.down.map((d) => d + 1))));
  return { rows, wide };
}

export function historyOf(f) {
  const { at, merge } = work();
  const shown = S.hist === 'all' || !at ? null : reachOf(f.commits, at);
  const all = shown ? f.commits.filter((one) => shown.has(one.sha)) : f.commits;
  const list = all.slice(0, S.histMost);
  const n = files().length;
  if (n > 0) {
    const msg = merge ? `Merge of ${merge.from}, not finished` : 'Not committed yet';
    list.unshift({ sha: 'work', p: at ? [at] : [], msg, work: true });
  }
  return { ...graphRows(list), more: all.length - Math.min(all.length, S.histMost) };
}
