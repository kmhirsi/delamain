import { must, read, refuse, run, saidOf } from './git-run.mjs';
import { FROM_LIST, keep, keepFiles, listed } from './git-keep.mjs';
import { branchOf, headOf, shaOf } from './git-names.mjs';
import { mergeOf } from './git-read.mjs';
import { statusOf } from './git-status.mjs';

const HOOK_MS = 30 * 60e3;
const MESSAGE_MAX = 20_000;
const LEFT = 'delamain:left:';
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const short = (sha) => sha.slice(0, 7);
const first = (text) => text.split(/\r?\n/u)[0];

export const notMerging = async (cwd) => {
  const merge = await mergeOf(cwd);
  return merge ? refuse(`Finish the ${merge.kind} first.`) : null;
};

export async function mustBeAt(cwd, sha) {
  if ((await headOf(cwd)) !== shaOf(sha)) {
    refuse('Something moved in between, so this can no longer be undone here.');
  }
}

export async function commit({ cwd, place, body }) {
  const [status, merge, old] = await Promise.all([statusOf(cwd), mergeOf(cwd), headOf(cwd)]);
  const words = String(body.message ?? '')
    .trim()
    .slice(0, MESSAGE_MAX);
  if (status.files.some((one) => one.s === 'C')) {
    refuse('Settle the conflicts first.');
  }
  if (merge && merge.kind !== 'merge') {
    refuse(`A ${merge.kind} is not finished here. End it in a terminal first.`);
  }
  const message = words || merge?.msg || refuse('Write a message first.');
  const staged = status.files.some((one) => one.staged);
  const all = !staged && !body.amend && !merge;
  const left = new Set(Array.isArray(body.leave) ? body.leave : []);
  const taken = all ? status.files.filter((one) => !left.has(one.path)).map((one) => one.path) : [];
  if (all && taken.length === 0) {
    refuse('There is nothing to commit.');
  }
  if (all) {
    await must(cwd, ['add', '-A', ...FROM_LIST], { input: listed(taken), timeoutMs: HOOK_MS });
  }
  const kept =
    body.amend && old
      ? await keep(
          cwd,
          {
            type: 'commits',
            what: `The commit before the amend: ${first(await read(cwd, 'log', '-1', '--format=%s', old))}`,
            why: `Amended on ${place.branch ?? 'no branch'}`,
            place: place.id,
          },
          { parents: [old] },
        )
      : null;
  const done = await run(cwd, ['commit', '-F', '-', ...(body.amend ? ['--amend'] : [])], {
    input: `${message}\n`,
    timeoutMs: HOOK_MS,
  });
  if (done.code !== 0) {
    if (all) {
      await (old ? run(cwd, ['reset', '-q']) : run(cwd, ['rm', '-r', '--cached', '-q', '.']));
    }
    refuse(`git did not commit:\n${saidOf(done)}`);
  }
  const sha = await headOf(cwd);
  return {
    say: `${body.amend ? 'Amended' : 'Committed'} ${short(sha)}: ${first(message)}`,
    sha,
    ...(old && !merge ? { undo: { act: 'uncommitTo', to: old, from: sha, mixed: all, kept } } : {}),
  };
}

export async function uncommitTo({ cwd, body }) {
  await mustBeAt(cwd, body.from);
  await must(cwd, ['reset', '-q', body.mixed ? '--mixed' : '--soft', shaOf(body.to)]);
  return { say: 'The commit is undone. Its changes are in your files again.' };
}

export async function uncommit({ cwd, place }) {
  await notMerging(cwd);
  const branch = (await branchOf(cwd)) ?? refuse('No branch is checked out here.');
  const [sha, parent, second] = (await read(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD')).trim().split(' ');
  if (!parent || second) {
    refuse(second ? 'The last commit is a merge.' : 'This is the first commit.');
  }
  const far = await read(cwd, 'for-each-ref', '--contains', sha, '--format=%(refname)', 'refs/remotes/');
  if (far.trim()) {
    refuse('The last commit is on origin already. Use Revert.');
  }
  const msg = (await read(cwd, 'log', '-1', '--format=%B', sha)).trim();
  await keep(
    cwd,
    { type: 'commits', what: `The undone commit: ${first(msg)}`, why: `Undone on ${branch}`, place: place.id },
    { parents: [sha] },
  );
  await must(cwd, ['reset', '-q', '--soft', parent]);
  return {
    say: 'The last commit is undone. Its files are staged again.',
    msg,
    undo: { act: 'uncommitTo', to: sha, from: parent },
  };
}

export async function revert({ cwd, body }) {
  const sha = shaOf(body.sha);
  await notMerging(cwd);
  const status = await statusOf(cwd);
  if (status.files.length > 0) {
    refuse('Commit or stash your changes before a revert.');
  }
  const old = await headOf(cwd);
  const parents = (await read(cwd, 'rev-list', '--parents', '-n', '1', sha)).trim().split(' ');
  if (parents.length !== 2) {
    refuse('Only a commit with one parent can be reverted here.');
  }
  const done = await run(cwd, ['revert', '--no-edit', sha], { timeoutMs: HOOK_MS });
  if (done.code !== 0) {
    await run(cwd, ['revert', '--abort']);
    refuse(`git could not take this commit back on its own, so nothing was changed:\n${saidOf(done)}`);
  }
  const now = await headOf(cwd);
  return {
    say: 'Reverted with a new commit. The old one stays in the history.',
    sha: now,
    undo: { act: 'moveBack', to: old, from: now },
  };
}

export async function moveBack({ cwd, place, body }) {
  await mustBeAt(cwd, body.from);
  await notMerging(cwd);
  await keep(
    cwd,
    { type: 'commits', what: `${place.branch ?? 'No branch'}, before Undo`, why: 'Undone', place: place.id },
    { parents: [shaOf(body.from)] },
  );
  await must(cwd, ['reset', '-q', '--keep', shaOf(body.to)]);
  return { say: 'Undone.' };
}

const stashesOf = async (cwd) =>
  (await read(cwd, 'stash', 'list', '--format=%H%x09%gs')).split(/\r?\n/u).flatMap((row) => {
    const [sha, ...words] = row.split('\t');
    return sha ? [{ sha, words: words.join('\t') }] : [];
  });

export async function stashFiles(cwd, status, words) {
  const paths = status.files
    .filter((one) => one.s !== 'S' && !one.path.endsWith('/'))
    .flatMap((one) => (one.from ? [one.path, one.from] : [one.path]));
  if (paths.length === 0) {
    refuse('There is nothing to stash.');
  }
  if (!status.head) {
    refuse('There is no commit yet, so git cannot stash. Commit first.');
  }
  const before = new Set((await stashesOf(cwd)).map((one) => one.sha));
  await must(cwd, ['stash', 'push', '-u', '-m', words, ...FROM_LIST], { input: listed(paths), timeoutMs: HOOK_MS });
  const made = (await stashesOf(cwd)).find((one) => !before.has(one.sha) && one.words.endsWith(`: ${words}`));
  return made ? { sha: made.sha, n: status.files.length } : refuse('git made no stash.');
}

export async function stashAll({ cwd, place, body }) {
  await notMerging(cwd);
  const status = await statusOf(cwd);
  const words = first(String(body.message ?? '').trim()).slice(0, 200) || `Work on ${place.branch ?? short(place.at)}`;
  const { sha, n } = await stashFiles(cwd, status, words);
  return { say: `Stashed ${many(n, 'file')}.`, stash: sha, undo: { act: 'stashPop', id: sha } };
}

export const leaveHere = async (cwd, status, branch) =>
  stashFiles(cwd, status, `${LEFT}${branch}: left when you went to another branch`);

async function stashAt(cwd, id) {
  const sha = shaOf(id);
  const all = (await read(cwd, 'stash', 'list', '--format=%H')).split(/\r?\n/u).filter(Boolean);
  const at = all.indexOf(sha);
  return at === -1 ? refuse('This stash is not there any more.') : { sha, ref: `stash@{${at}}` };
}

async function applied(cwd, sha) {
  await notMerging(cwd);
  const exact = await run(cwd, ['stash', 'apply', '--index', sha]);
  if (exact.code === 0) {
    return;
  }
  const status = await statusOf(cwd);
  if (status.files.some((one) => one.s === 'C')) {
    refuse('Some lines clash with your files. The stash is still there: settle the conflicts first.');
  }
  const plain = await run(cwd, ['stash', 'apply', sha]);
  if (plain.code !== 0) {
    refuse(`git could not bring it back, and the stash is still there:\n${saidOf(plain)}`);
  }
}

export async function stashApply({ cwd, body }) {
  const { sha } = await stashAt(cwd, body.id);
  await applied(cwd, sha);
  return { say: 'The files are back. The stash is still there.' };
}

export async function stashPop({ cwd, body }) {
  const { sha } = await stashAt(cwd, body.id);
  await applied(cwd, sha);
  const now = await stashAt(cwd, sha);
  await must(cwd, ['stash', 'drop', '-q', now.ref]);
  return { say: 'Your files are back.' };
}

export async function broughtBack(cwd, left) {
  if (!left) {
    return 'your files are as they were';
  }
  try {
    await stashPop({ cwd, body: { id: left.sha } });
    return 'your files are as they were';
  } catch {
    return 'your files are in a stash';
  }
}

export async function stashDrop({ cwd, place, body }) {
  const { sha } = await stashAt(cwd, body.id);
  const msg = first(await read(cwd, 'log', '-1', '--format=%s', sha)).replace(/^(?:WIP on|On) [^:]+: /u, '');
  const id = await keep(
    cwd,
    {
      type: 'stash',
      what: `The stash “${msg.replace(/^delamain:left:(?<b>[^:]+): .*$/u, 'Left on $<b>')}”`,
      why: 'Dropped',
      msg,
      place: place.id,
    },
    { parents: [sha] },
  );
  const now = await stashAt(cwd, sha);
  await must(cwd, ['stash', 'drop', '-q', now.ref]);
  return { say: 'Dropped the stash. A copy is in Kept copies.', undo: { act: 'restore', id } };
}

export async function saveWork(cwd, place, about, more) {
  const status = await statusOf(cwd);
  const paths = status.files.filter((one) => one.s !== 'S' && !one.path.endsWith('/')).map((one) => one.path);
  return paths.length > 0 || more?.ignored?.length > 0
    ? {
        ...(await keepFiles(cwd, paths, { place: place.id, folder: place.name, branch: place.branch, ...about }, more)),
        paths,
      }
    : null;
}
