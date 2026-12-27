import { readFileSync } from 'node:fs';
import { readMark } from '../../update-gh-board/private-mark.mjs';
import { gitRaw, gitText, PRIVATE_PATHS, upstreamFiles, upstreamOf } from './files.mjs';
import { OUTGOING_REFS } from './outgoing.mjs';

const INTERNAL = /^refs\/heads\/(?:parent|ticket)\//u;
const GONE = /^0+$/u;

const lines = (root, args) => gitText(root, args).split('\n').filter(Boolean);

const resolved = (root, ref) => {
  try {
    return gitText(root, ['rev-parse', '--verify', '--quiet', ref]);
  } catch {
    return null;
  }
};

function privateIn(root, range) {
  const args = ['log', '-z', '--name-only', '--format=', '--diff-filter=AMR', ...range, '--', ...PRIVATE_PATHS];
  const theirs = upstreamFiles(root, PRIVATE_PATHS);
  return gitRaw(root, args)
    .toString('utf8')
    .split('\0')
    .map((file) => file.trim())
    .filter((file) => file && !theirs.has(file));
}

function refusedRef(root, { local, sha, remote }) {
  if (local.startsWith(OUTGOING_REFS) && resolved(root, local) === sha) {
    return null;
  }
  if (INTERNAL.test(local) || INTERNAL.test(remote)) {
    return `${remote} is an internal swarm branch.`;
  }
  const upstream = upstreamOf(root);
  const range = upstream ? [sha, `^${upstream}`] : [sha];
  const own = new Set(
    lines(root, [
      'rev-list',
      '--glob=refs/heads/parent/*',
      '--glob=refs/heads/ticket/*',
      ...(upstream ? [`^${upstream}`] : []),
    ]),
  );
  if (lines(root, ['rev-list', ...range]).some((commit) => own.has(commit))) {
    return `${remote} holds commits of an internal swarm branch.`;
  }
  const [file] = privateIn(root, range);
  return file ? `${remote} holds your private file ${file}.` : null;
}

export function refusedPush(root, input) {
  if (!readMark(root)) {
    return null;
  }
  for (const line of input.split('\n').filter(Boolean)) {
    const [local, sha, remote] = line.split(' ');
    const reason = GONE.test(sha) ? null : refusedRef(root, { local, sha, remote });
    if (reason) {
      return reason;
    }
  }
  return null;
}

const reason = refusedPush(process.cwd(), readFileSync(0, 'utf8'));
if (reason) {
  process.stderr.write(`Refused in private mode: ${reason} Publish with delamain swarm publish.\n`);
  process.exitCode = 1;
}
