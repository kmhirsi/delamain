import { git, gitOk } from '../run-files/proc.mjs';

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
