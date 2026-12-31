import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { must, refuse, run, saidOf } from './git-run.mjs';
import { FROM_LIST, keepFiles, listed } from './git-keep.mjs';
import { hashOf, joined, partsOf } from './git-conflict.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { patchOf } from './git-patch.mjs';
import { indexSide, statusOf, workSide } from './git-status.mjs';

const base = (file) => file.split('/').at(-1);
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const namesOf = (files) => (files.length === 1 ? base(files[0]) : many(files.length, 'file'));

function picked(status, paths) {
  const all = new Map(status.files.map((one) => [one.path, one]));
  const asked = [...new Set(Array.isArray(paths) ? paths : [])];
  const found = asked.map((one) => all.get(one));
  if (asked.length === 0 || found.some((one) => !one)) {
    refuse('The files changed in between. Look again, then try once more.');
  }
  return found;
}

const spread = (files) => files.flatMap((one) => (one.from ? [one.path, one.from] : [one.path]));

export async function stage({ cwd, body }) {
  const status = await statusOf(cwd);
  const files = picked(status, body.paths).filter((one) => one.s !== 'C');
  if (files.length > 0) {
    await must(cwd, ['add', '-A', ...FROM_LIST], {
      input: listed(spread(files.filter((one) => one.work))) || undefined,
    });
  }
  return { say: `Staged ${namesOf(files.map((one) => one.path))}.`, quiet: files.length === 1 };
}

export async function unstage({ cwd, body }) {
  const status = await statusOf(cwd);
  const files = picked(status, body.paths).filter((one) => one.staged);
  if (files.length > 0) {
    const names = listed(spread(files));
    await (status.head
      ? must(cwd, ['restore', '--staged', ...FROM_LIST], { input: names })
      : must(cwd, ['rm', '--cached', '-q', ...FROM_LIST], { input: names }));
  }
  return { say: `Unstaged ${namesOf(files.map((one) => one.path))}.`, quiet: files.length === 1 };
}

async function hunkPatch(cwd, side, { path: file, hunk }) {
  const patch = (await side(cwd)).patches.get(file);
  const one = patch?.hunks.find((x) => x.id === hunk);
  if (!one) {
    refuse('This block changed in between. Look again, then try once more.');
  }
  if (patch.whole) {
    refuse('Only the whole file can be staged or discarded here.');
  }
  const text = patchOf(patch, [one]);
  return text.includes('\uFFFD') ? refuse('This file is not UTF-8 text, so only the whole file can be taken.') : text;
}

async function apply(cwd, args, patch) {
  const done = await run(cwd, ['apply', '--whitespace=nowarn', '--recount', ...args, '-'], { input: patch });
  if (done.code !== 0) {
    refuse(`git could not take this block alone:\n${saidOf(done)}`);
  }
}

export async function stageHunk({ cwd, body }) {
  await apply(cwd, ['--cached'], await hunkPatch(cwd, workSide, body));
  return { say: `Staged a block of ${base(body.path)}.`, quiet: true };
}

export async function unstageHunk({ cwd, body }) {
  await apply(cwd, ['--cached', '--reverse'], await hunkPatch(cwd, indexSide, body));
  return { say: `Unstaged a block of ${base(body.path)}.`, quiet: true };
}

export function dropFile(cwd, file) {
  const full = path.join(cwd, file);
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (!stat) {
    return;
  }
  if (stat.isDirectory()) {
    refuse(`${file} is a folder with its own git repo, so Delamain leaves it alone.`);
  }
  unlinkSync(full);
  let dir = path.dirname(full);
  while (dir.length > cwd.length && dir.startsWith(cwd) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

export async function discard({ cwd, place, body }) {
  const status = await statusOf(cwd);
  const files = picked(status, body.paths).filter((one) => one.work && one.s !== 'S' && one.s !== 'C');
  if (files.length === 0) {
    refuse('There is nothing to discard here.');
  }
  const patch = body.hunk ? await hunkPatch(cwd, workSide, { path: files[0].path, hunk: body.hunk }) : null;
  const paths = files.map((one) => one.path);
  const nested = paths.find((one) => one.endsWith('/'));
  if (nested) {
    refuse(`${nested} is a folder with its own git repo, so Delamain leaves it alone.`);
  }
  const { id } = await keepFiles(cwd, paths, {
    what: patch
      ? `A discarded block of ${base(paths[0])}`
      : `The discarded ${paths.length === 1 ? 'file ' : ''}${namesOf(paths)}`,
    why: `Discarded on ${place.branch ?? 'no branch'}`,
    place: place.id,
    folder: place.name,
    branch: place.branch,
  });
  if (patch) {
    await apply(cwd, ['--reverse'], patch);
  } else {
    const known = files.filter((one) => one.s !== 'U').map((one) => one.path);
    if (known.length > 0) {
      await must(cwd, ['restore', '--worktree', ...FROM_LIST], { input: listed(known) });
    }
    for (const one of files.filter((x) => x.s === 'U')) {
      dropFile(cwd, one.path);
    }
  }
  return {
    say: `${patch ? `Discarded a block of ${base(paths[0])}` : `Discarded ${namesOf(paths)}`}. A copy is in Kept copies.`,
    undo: { act: 'restore', id },
  };
}

export async function settle({ cwd, place, body }) {
  const status = await statusOf(cwd);
  const [file] = picked(status, [body.path]);
  if (file.s !== 'C') {
    refuse('This file is settled already.');
  }
  const full = path.join(cwd, file.path);
  if (body.whole) {
    const side = { mine: '--ours', theirs: '--theirs' }[body.whole] ?? refuse('Choose yours or theirs.');
    const open = status.files.filter((one) => one.s === 'C').map((one) => one.path);
    await keepFiles(cwd, open, {
      files: [file.path],
      what: `${base(file.path)}, before you chose a whole side`,
      why: 'Settled in a merge',
      place: place.id,
      folder: place.name,
      branch: place.branch,
    });
    const took = await run(cwd, ['checkout', side, '--', file.path]);
    if (took.code === 0) {
      await must(cwd, ['add', '-f', '--', file.path]);
    } else {
      const gone = { DU: 'mine', UD: 'theirs', UA: 'mine', AU: 'theirs', DD: body.whole }[file.xy] === body.whole;
      if (!gone) {
        refuse(saidOf(took));
      }
      await must(cwd, ['rm', '-q', '-f', '--', file.path]);
    }
    return { say: `${base(file.path)} is settled and staged. What was in it is in Kept copies.` };
  }
  const text = await readFile(full, 'utf8');
  if (hashOf(text) !== body.hash) {
    refuse('The file changed in between. Look again, then choose once more.');
  }
  const parts = partsOf(text);
  const picks = Array.isArray(body.picks) ? body.picks : [];
  const wanted = parts.filter((part) => part.mine).length;
  if (picks.length !== wanted || picks.some((one) => !['mine', 'theirs', 'both'].includes(one))) {
    refuse('Choose every block first.');
  }
  await writeFile(full, joined(parts, picks));
  await must(cwd, ['add', '-f', '--', file.path]);
  return { say: `${base(file.path)} is settled and staged.` };
}
