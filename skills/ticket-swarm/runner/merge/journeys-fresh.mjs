import path from 'node:path';
import { readJson } from '../files.mjs';

export const JOURNEYS_DIR = path.join('.claude', 'journeys');
export const STAMP_FILE = 'capture.json';

const NO_SCREEN =
  /(?:^|\/)(?:__tests__|\.github|\.claude|\.vscode)\/|\.(?:test|spec|e2e)\.[cm]?[jt]sx?$|(?:^|\/)(?:readme|changelog|contributing|license|claude|agents|glossary)(?:\.(?:md|txt))?$/iu;

const draws = (file, folders) => !NO_SCREEN.test(file) && folders.some((folder) => file.startsWith(folder));

export function readStamp(root) {
  const stamp = readJson(path.join(root, JOURNEYS_DIR, STAMP_FILE));
  return stamp?.version === 1 && stamp.stories && stamp.places ? stamp : null;
}

function commitsOf(git, since, head) {
  try {
    const out = git('log', '--format=%x01%H%x02%s', '--name-only', `${since}..${head}`);
    return out
      .split('\u0001')
      .filter((chunk) => chunk.trim())
      .map((chunk) => {
        const [first, ...files] = chunk.split('\n').map((line) => line.trim());
        const [sha, subject = ''] = first.split('\u0002');
        return { sha, subject, files: files.filter(Boolean) };
      });
  } catch {
    return null;
  }
}

export function freshnessOf(stamp, git, head = 'HEAD') {
  let sha = null;
  try {
    sha = git('rev-parse', head).trim() || null;
  } catch {
    sha = null;
  }
  if (!stamp) {
    return { stamp: null, head: sha, at: null, commitsSince: null, places: [], stale: [], unknown: [] };
  }
  const logs = new Map();
  const logOf = (commit) => {
    if (!commit || !sha) return null;
    if (!logs.has(commit)) logs.set(commit, commitsOf(git, commit, sha));
    return logs.get(commit);
  };
  const stories = Object.entries(stamp.stories);
  const stale = new Set();
  const places = Object.entries(stamp.places).map(([id, folders]) => {
    const through = stories.filter(([, story]) => story.places.includes(id));
    const changed = new Map();
    let known = false;
    const staleHere = [];
    for (const [story, { commit }] of through) {
      const log = logOf(commit);
      if (!log) continue;
      known = true;
      const touching = log.filter((one) => one.files.some((file) => draws(file, folders)));
      for (const one of touching) {
        changed.set(one.sha, {
          subject: one.subject,
          files: one.files.filter((file) => draws(file, folders)),
        });
      }
      if (touching.length > 0) {
        staleHere.push(story);
        stale.add(story);
      }
    }
    return {
      id,
      files: [...new Set([...changed.values()].flatMap((one) => one.files))].toSorted(),
      commits: known ? changed.size : null,
      log: [...changed].map(([hash, one]) => ({ sha: hash, subject: one.subject })),
      folders,
      stories: staleHere.toSorted(),
    };
  });
  const since = logOf(stamp.commit);
  return {
    stamp: { commit: stamp.commit ?? null, at: stamp.at ?? null },
    head: sha,
    at: stamp.at ?? null,
    commitsSince: since ? since.length : null,
    places: places.toSorted((a, b) => (b.commits ?? -1) - (a.commits ?? -1) || a.id.localeCompare(b.id)),
    stale: [...stale].toSorted(),
    unknown: sha
      ? stories
          .filter(([, { commit }]) => !logOf(commit))
          .map(([id]) => id)
          .toSorted()
      : [],
  };
}
