// A closed blocker built by a swarm of another parent: its code reaches this base only when that parent lands.
import { git, gitOk } from '../run-files/proc.mjs';

/**
 * Where the code of closed blocker `b` waits, as the `parent/<p>` branches that hold its squash commit (a
 * commit titled `#<b> `), when that commit is not on `base`; [] when it is on `base`, or when no parent branch
 * holds one (a blocker closed by hand or by a merged PR counts as landed).
 * On p349, #370 started on `parent/349` as soon as #352 closed on `parent/329`, without #352's code.
 */
export function blockerElsewhere(root, b, base, g = { git, gitOk }) {
  let sha = '';
  try {
    sha = String(g.git(root, 'log', '--branches=parent/*', '-1', '--format=%H', `--grep=^#${b} `)).trim();
  } catch {
    return [];
  }
  if (!sha || g.gitOk(root, 'merge-base', '--is-ancestor', sha, base)) {
    return [];
  }
  try {
    return String(g.git(root, 'branch', '--list', 'parent/*', '--contains', sha, '--format=%(refname:short)'))
      .split(/\r?\n/u)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return ['another parent branch'];
  }
}
