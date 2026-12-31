import { lstatSync } from 'node:fs';
import path from 'node:path';
import { inTurn, line, must, refuse, run } from './git-run.mjs';
import { FROM_LIST, blobsAt, forget, keepFiles, listed, oneKept, treeOfFiles } from './git-keep.mjs';
import { headOf, tipOf } from './git-names.mjs';
import { refExists } from './git-read.mjs';
import { dropFile, namesOf } from './git-files.mjs';
import { notMerging } from './git-commit.mjs';
import { statusOf } from './git-status.mjs';

const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function freeName(cwd, name, n = 1) {
  const now = n === 1 ? name : `${name}-${n}`;
  return (await tipOf(cwd, 'head', now)) ? freeName(cwd, name, n + 1) : now;
}

async function branchBack(cwd, name, sha, up = '') {
  const now = await freeName(cwd, name);
  await must(cwd, ['branch', '--no-track', now, sha]);
  if (up && (await refExists(cwd, up))) {
    await run(cwd, ['branch', `--set-upstream-to=${up.replace(/^refs\/remotes\//u, '')}`, now]);
  }
  return now;
}

async function filesBack(kept, target) {
  const cwd = target.path;
  await notMerging(cwd);
  const now = await treeOfFiles(
    cwd,
    kept.files.filter((file) => lstatSync(path.join(cwd, file), { throwIfNoEntry: false })?.isDirectory() !== true),
  );
  const [saved, mine, start] = await Promise.all([
    blobsAt(cwd, kept.sha, kept.files),
    blobsAt(cwd, now, kept.files),
    blobsAt(cwd, kept.parents[0], kept.files),
  ]);
  const newer = kept.files.filter((file) => mine.get(file) !== start.get(file) && mine.get(file) !== saved.get(file));
  if (newer.length > 0) {
    await keepFiles(cwd, newer, {
      what: `Your newer ${namesOf(newer)}`,
      why: 'Replaced by a copy that you brought back',
      place: target.id,
      folder: target.name,
      branch: target.branch,
    });
  }
  const there = kept.files.filter((file) => saved.has(file));
  if (there.length > 0) {
    await must(cwd, ['restore', `--source=${kept.sha}`, '--worktree', ...FROM_LIST], { input: listed(there) });
  }
  for (const file of kept.files.filter((one) => !saved.has(one))) {
    dropFile(cwd, file);
  }
  const also = newer.length > 0 ? ` Your newer ${namesOf(newer)} went to Kept copies.` : '';
  return { say: `${many(kept.files.length, 'file')} back in ${target.name}.${also}`, tab: 'changes', place: target.id };
}

async function asStash(cwd, kept, words) {
  await must(cwd, ['stash', 'store', '-m', words, kept.sha]);
}

async function mergeBack(cwd, kept) {
  await notMerging(cwd);
  const status = await statusOf(cwd);
  if (status.files.length > 0) {
    refuse('Commit or stash your changes first.');
  }
  if ((await headOf(cwd)) !== kept.head) {
    refuse('The branch has moved since, so this merge cannot be opened again. Merge once more instead.');
  }
  await run(cwd, ['merge', '--no-commit', '--no-ff', kept.theirs]);
  const saved = await blobsAt(cwd, kept.sha, kept.settled);
  const there = kept.settled.filter((file) => saved.has(file));
  if (there.length > 0) {
    await must(cwd, ['checkout', kept.sha, ...FROM_LIST], { input: listed(there) });
  }
  const gone = kept.settled.filter((file) => !saved.has(file));
  if (gone.length > 0) {
    await must(cwd, ['rm', '-q', '-f', '--ignore-unmatch', ...FROM_LIST], { input: listed(gone) });
  }
  return { say: 'The merge is open again, with your choices.', tab: 'changes' };
}

const BACK = {
  files: async ({ cwd, all }, kept) => {
    const target = all.places.find((one) => one.id === kept.place && !one.gone);
    if (target) {
      return filesBack(kept, target);
    }
    await asStash(cwd, kept, `From the folder ${kept.folder}`);
    return { say: `The folder ${kept.folder} is gone, so its files are in a stash.`, tab: 'stashes' };
  },
  stash: async ({ cwd }, kept) => {
    await must(cwd, ['stash', 'store', '-m', kept.msg || 'A stash that came back', kept.parents[0]]);
    return { say: 'The stash is back.', tab: 'stashes' };
  },
  branch: async ({ cwd }, kept) => {
    const name = await branchBack(cwd, kept.name, kept.parents[0], kept.up);
    return { say: `${name} is back.`, tab: 'branches' };
  },
  commits: async ({ cwd }, kept) => {
    const name = await branchBack(cwd, `kept/${kept.parents[0].slice(0, 7)}`, kept.parents[0]);
    return { say: `It is back as the branch ${name}.`, tab: 'branches' };
  },
  tree: async ({ cwd }, kept) => {
    const name = kept.name ? await branchBack(cwd, kept.name, kept.parents[0], kept.up) : null;
    if (kept.files.length > 0) {
      await asStash(cwd, kept, `From the worktree ${kept.folder}`);
    }
    const work =
      kept.files.length > 0
        ? ` Its ${many(kept.files.length, 'uncommitted file')} ${kept.files.length === 1 ? 'is' : 'are'} in a stash.`
        : '';
    return { say: `${name ? `${name} is back.` : ''}${work}`.trim(), tab: 'branches' };
  },
  merge: async ({ cwd }, kept) => mergeBack(cwd, kept),
};

async function back(context, id) {
  const kept = await oneKept(context.cwd, id);
  const act = Object.hasOwn(BACK, kept.type) ? BACK[kept.type] : refuse('Delamain does not know this kind of copy.');
  const done = await act(context, kept);
  if ((await line(context.cwd, 'rev-parse', '--verify', '--quiet', `refs/delamain/kept/${kept.id}`)) === kept.sha) {
    await forget(context.cwd, kept);
  }
  return done;
}

export async function restore(context) {
  const { body } = context;
  const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200) : [body.id];
  const done = await inTurn(ids, async (id) => back(context, id));
  return done.length === 1 ? done[0] : { say: `${done.length} copies are back.`, tab: 'branches' };
}
