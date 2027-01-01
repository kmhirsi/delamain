import { GitError, refuse } from './git-run.mjs';
import { oneKept, sweepKept } from './git-keep.mjs';
import { shaOf, targetOf } from './git-names.mjs';
import { NO_REPO, placeOf, placesOf } from './git-places.mjs';
import { commitOf, compareOf, familyOf, pinOf, stashOf, workOf } from './git-read.mjs';
import { discard, settle, stage, stageHunk, unstage, unstageHunk } from './git-files.mjs';
import {
  commit,
  moveBack,
  revert,
  stashAll,
  stashApply,
  stashDrop,
  stashPop,
  uncommit,
  uncommitTo,
} from './git-commit.mjs';
import {
  checkout,
  createBranch,
  deleteBranch,
  goBack,
  lookCheckout,
  lookDelete,
  lookHere,
  lookMerge,
  lookPush,
  merge,
  renameBranch,
  stopMerge,
  uncreate,
  updateSubmodule,
} from './git-branch.mjs';
import { addRemote, deleteFar, fetch, pull, push } from './git-remote.mjs';
import { clean, lookClean, verdictsOf } from './git-clean.mjs';
import { restore } from './git-restore.mjs';
import { isBusy } from './git-live.mjs';
import { limited } from './git-run.mjs';

const HOUR = 60 * 60e3;
const ACTS = {
  stage,
  unstage,
  stageHunk,
  unstageHunk,
  discard,
  settle,
  commit,
  uncommit,
  uncommitTo,
  revert,
  moveBack,
  stashAll,
  stashApply,
  stashPop,
  stashDrop,
  checkout,
  goBack,
  createBranch,
  uncreate,
  renameBranch,
  deleteBranch,
  merge,
  stopMerge,
  updateSubmodule,
  fetch,
  pull,
  push,
  deleteFar,
  addRemote,
  clean,
  restore,
};
const LOOKS = {
  here: lookHere,
  checkout: lookCheckout,
  delete: lookDelete,
  merge: lookMerge,
  push: lookPush,
  clean: lookClean,
};
const ANYWHERE = new Set([
  'fetch',
  'clean',
  'updateSubmodule',
  'deleteBranch',
  'renameBranch',
  'stashDrop',
  'deleteFar',
  'addRemote',
]);

const swept = new Map();
const turns = new Map();

async function answer(work) {
  try {
    return { ok: true, ...(await work()) };
  } catch (error) {
    if (error instanceof GitError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

function swept1(cwd) {
  if (Date.now() - (swept.get(cwd) ?? 0) > HOUR) {
    swept.set(cwd, Date.now());
    void sweepKept(cwd).catch(() => {});
  }
}

const plain = ({ bare: _bare, ...one }) => one;

export async function viewOf(where, id) {
  const seen = await answer(async () => {
    const all = await placeOf(where, id);
    const { place } = all;
    if (place.gone || place.bare) {
      refuse(place.gone ? `The folder ${place.name} is not on this disk.` : 'A bare repo has no files to show.');
    }
    swept1(place.path);
    const held = place.fam === 'main' ? all.bases : new Map();
    const subs = all.places.filter((one) => one.kind === 'submodule' && !one.gone);
    const [fam, work, pins] = await Promise.all([
      familyOf(place.path, { held }),
      workOf(place),
      limited(subs, 4, async (one) => [one.id, await pinOf(one)]),
    ]);
    const pin = new Map(pins);
    return {
      here: all.here,
      place: place.id,
      now: Date.now(),
      places: all.places.map((one) => Object.assign(plain(one), pin.has(one.id) ? { pin: pin.get(one.id) } : {})),
      fam,
      work,
    };
  });
  return seen.error === NO_REPO ? { ok: true, none: NO_REPO } : seen;
}

export async function treesView(where) {
  return answer(async () => {
    const all = await placesOf(where);
    const { list, files } = await verdictsOf(all);
    const rest = all.places.filter((one) => one.fam !== 'main' && !one.gone);
    const others = await limited(rest, 4, async (one) => {
      const { files: own, branch } = await workOf(one).catch(() => ({ files: [], branch: null }));
      const { heads, url, remote } = await familyOf(one.path);
      return [
        one.id,
        {
          files: own.map(({ path, s, staged, work }) => ({ path, s, staged, work })),
          url,
          remote,
          push: heads[branch]?.push ?? null,
        },
      ];
    });
    return { list, files, others: Object.fromEntries(others) };
  });
}

export async function markOf(where, { all: wanted = false, sizes = {} } = {}) {
  return answer(async () => {
    const all = await placeOf(where, null);
    const { files, more } = await workOf(all.place);
    const { list } = wanted ? await verdictsOf(all) : { list: [] };
    const mb = list
      .filter((one) => one.sort === 'safe' && one.place && !one.gone)
      .reduce((sum, one) => sum + (sizes[one.place]?.mb ?? 0), 0);
    return { place: all.place.id, name: all.place.name, n: files.length + (more ?? 0), mb };
  });
}

export async function placesFor(where) {
  return answer(async () => {
    const all = await placesOf(where);
    return {
      main: all.main.path,
      places: all.places.filter((one) => !one.bare).map(({ id, path, gone }) => ({ id, path, gone })),
    };
  });
}

export async function rootFor(where, id) {
  return answer(async () => {
    const { place } = await placeOf(where, id);
    return { root: place.fam === 'main' ? null : place.path };
  });
}

export async function oneOf(where, asked) {
  return answer(async () => {
    const { place } = await placeOf(where, asked.place);
    const cwd = place.path;
    if (asked.what === 'commit') {
      return (await commitOf(cwd, shaOf(asked.id))) ?? refuse('This commit is not here.');
    }
    if (asked.what === 'stash') {
      return stashOf(cwd, shaOf(asked.id));
    }
    if (asked.what === 'kept') {
      return oneKept(cwd, asked.id);
    }
    const [a, b] = await Promise.all([targetOf(cwd, asked.a), targetOf(cwd, asked.b)]);
    return compareOf(cwd, a.sha, b.sha);
  });
}

export async function lookOf(where, body) {
  return answer(async () => {
    const look = Object.hasOwn(LOOKS, body.what) ? LOOKS[body.what] : refuse('There is nothing to look at.');
    const all = await placeOf(where, body.place);
    return look({ ...where, all, place: all.place, cwd: all.place.path, body });
  });
}

async function act(where, body) {
  const run = Object.hasOwn(ACTS, body.act) ? ACTS[body.act] : refuse('Delamain does not know this act.');
  const all = await placeOf(where, body.place);
  const { place } = all;
  if (place.gone && body.act !== 'updateSubmodule') {
    refuse(`The folder ${place.name} is not on this disk.`);
  }
  if (isBusy(place.agent) && !ANYWHERE.has(body.act)) {
    const who = place.agent.ticket ? `The ${place.agent.role} of #${place.agent.ticket}` : 'An agent';
    refuse(`${who} works here. Nothing was changed.`);
  }
  return run({ ...where, all, place, cwd: place.path, body });
}

export async function actOf(where, body) {
  const before = turns.get(where.root) ?? Promise.resolve();
  const mine = before.then(async () => answer(async () => act(where, body)));
  const done = mine.then(
    () => {},
    () => {},
  );
  turns.set(where.root, done);
  return mine;
}
