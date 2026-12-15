// How fresh the capture of the journeys is (`.claude/journeys`, the Design view): which commits since the capture
// changed the code of each place it shows. Reads the stamp the capture writes (`capture.json`: the commit and time
// of each story, the places it went through and the folders of each place) and asks git; it never imports the
// journeys, so the Web UI server and the runner can both use it.
import path from 'node:path';
import { readJson } from '../files.mjs';

/** The folder of the capture, under the repo root, and its stamp in it. */
export const JOURNEYS_DIR = path.join('.claude', 'journeys');
export const STAMP_FILE = 'capture.json';

/** The stamp of the capture under `root`; null with none, or one that is not a stamp. */
export function readStamp(root) {
  const stamp = readJson(path.join(root, JOURNEYS_DIR, STAMP_FILE));
  return stamp?.version === 1 && stamp.stories && stamp.places ? stamp : null;
}

/**
 * The commits of `git log` from `since` to `head`, newest first, each with its subject and the files it changed;
 * null when git cannot say.
 */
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

/**
 * The freshness of a capture: for each place it shows, the commits since the capture of the stories through it that
 * changed the folders of its code (`log`, newest first, with their subjects), and the files they changed.
 * `git(...args)` runs git in the checkout of the app and gives its output (it throws on failure); `head` is the
 * commit to compare with. A place has `commits: null` when git cannot tell, such as a stamp of a commit that this
 * checkout does not have. `stale` lists the stories that go through a place with commits since their capture.
 * @param {object | null} stamp the stamp of the capture (`readStamp`), null with none
 * @param {(...args: string[]) => string} git
 * @returns {{ stamp: { commit: string | null, at: string } | null, head: string | null, at: string | null,
 *   commitsSince: number | null, places: { id: string, files: string[], commits: number | null,
 *   log: { sha: string, subject: string }[], folders: string[], stories: string[] }[], stale: string[] }}
 */
export function freshnessOf(stamp, git, head = 'HEAD') {
  let sha = null;
  try {
    sha = git('rev-parse', head).trim() || null;
  } catch {
    sha = null;
  }
  if (!stamp) {
    return { stamp: null, head: sha, at: null, commitsSince: null, places: [], stale: [] };
  }
  // One log per commit the stories were captured at: a partial capture leaves stories of older commits.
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
    // The commits that changed the place, newest first: the log of the oldest commit holds every other one.
    const changed = new Map();
    let known = false;
    const staleHere = [];
    for (const [story, { commit }] of through) {
      const log = logOf(commit);
      if (!log) continue;
      known = true;
      const touching = log.filter((one) => one.files.some((file) => folders.some((folder) => file.startsWith(folder))));
      for (const one of touching) {
        changed.set(one.sha, {
          subject: one.subject,
          files: one.files.filter((file) => folders.some((folder) => file.startsWith(folder))),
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
  };
}
