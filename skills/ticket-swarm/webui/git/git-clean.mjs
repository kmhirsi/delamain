import { existsSync, lstatSync, readlinkSync, renameSync, symlinkSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { isLink, removeDir, renameRetry } from '../../runner/interface-files.mjs';
import { dropTree } from '../../private/sync.mjs';
import { limited, line, must, read, refuse, rows, run, saidOf } from './git-run.mjs';
import { isIn, keep, keepFiles, lonelyOf } from './git-keep.mjs';
import { headOf, nameOf } from './git-names.mjs';
import { basesOf, familyOf, orphansOf, sameAsMerged, touchedOf } from './git-read.mjs';
import { deleteBranch } from './git-branch.mjs';
import { dropFile } from './git-files.mjs';
import { linkedSubmodules, placesOf } from './git-places.mjs';
import { statusOf } from './git-status.mjs';

const DAY = 24 * 60 * 60e3;
export const UNUSED_DAYS = 14;
const SAVED_BYTES = 5 * 1024 * 1024;
const WALKS = 24;
const MAIN_LINE = 4000;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sentence = (list) => list.map((one) => one.replace(/^./u, (c) => c.toUpperCase())).join('. ');
const daysOf = (ms) => many(Math.max(0, Math.floor(ms / DAY)), 'day');

const NAMED = { working: 'works here', paused: 'goes on here when the run resumes' };

function usedBy(one, here) {
  if (one.kind === 'main') {
    return 'The main folder of the repo';
  }
  if (NAMED[one.agent?.state]) {
    const who = one.agent.ticket ? `The ${one.agent.role} of #${one.agent.ticket}` : 'An agent';
    return `${who} ${NAMED[one.agent.state]}`;
  }
  if (one.sessions?.length > 0) {
    return 'An agent session is open in it';
  }
  if (one.lock && !one.lock.left) {
    return `Locked in git${one.lock.reason ? `: ${one.lock.reason}` : ''}`;
  }
  return one.id === here ? 'Delamain is open on it' : null;
}

export function judgeTree(one, { here, now, landed, young, lonely, files, touched, goneUp }) {
  const used = usedBy(one, here);
  if (used) {
    return { sort: 'use', why: used };
  }
  if (one.gone) {
    return { sort: 'safe', why: 'The folder is gone from the disk, but git still lists it. Only the note in git goes' };
  }
  const age = now - touched;
  const fresh = age < UNUSED_DAYS * DAY;
  if (young && fresh) {
    return { sort: 'use', why: `Made ${daysOf(age)} ago, with no commit on it yet` };
  }
  if (landed && files === 0) {
    const done =
      one.agent?.state === 'done'
        ? `ticket #${one.agent.ticket} is done and landed in ${landed}`
        : `merged into ${landed}`;
    return {
      sort: 'safe',
      why: sentence([
        done,
        'nothing uncommitted',
        'nobody uses it',
        ...(goneUp ? ['its branch on origin is gone'] : []),
      ]),
    };
  }
  if (fresh && !landed) {
    return {
      sort: 'use',
      why: age < DAY ? 'Something changed here today' : `Something changed here ${daysOf(age)} ago`,
    };
  }
  return {
    sort: 'look',
    why: sentence([
      ...(files > 0 ? [`${many(files, 'file')} not committed`] : []),
      ...(lonely > 0 ? [`${many(lonely, 'commit')} only on this PC`] : []),
      ...(landed ? [] : ['not merged']),
      `no change for ${daysOf(age)}`,
    ]),
  };
}

export function judgeBranch(name, head, { now, landed, lonely }) {
  const alone = head.gone ? ['its branch on origin is gone'] : [];
  if (landed) {
    return { sort: 'safe', why: sentence([`merged into ${landed}`, 'in no folder', ...alone]) };
  }
  const age = now - head.t;
  return age > UNUSED_DAYS * DAY
    ? {
        sort: 'look',
        why: sentence([
          ...(lonely > 0 ? [`${many(lonely, 'commit')} only on this PC`] : []),
          'not merged',
          `no commit for ${daysOf(age)}`,
          ...alone,
        ]),
      }
    : null;
}

async function landingsOf(cwd, family, held) {
  const { main, bases } = await basesOf(cwd, held);
  const base = bases[0] ? await line(cwd, 'rev-parse', `${bases[0][1]}^{commit}`) : '';
  const open = Object.entries(family.heads).filter(([name, one]) => name !== main && !one.landed);
  const [same, line1] = await Promise.all([
    base && open.length > 0
      ? sameAsMerged(
          cwd,
          base,
          open.map(([, one]) => one.tip),
        )
      : new Set(),
    base ? read(cwd, 'rev-list', '--first-parent', '-n', String(MAIN_LINE), base) : '',
  ]);
  const mainLine = new Set(rows(line1));
  const landed = (name) => {
    const one = family.heads[name];
    if (!one || name === main) {
      return null;
    }
    return one.landed ?? (same.has(one.tip) ? main : null);
  };
  const landedAt = async (sha) => {
    const into = await limited(bases, 3, async ([, ref]) => isIn(cwd, sha, ref));
    return bases[into.indexOf(true)]?.[0] ?? null;
  };
  return { landed, landedAt, young: (sha) => mainLine.has(sha) };
}

export async function verdictsOf(all, { family = null, now = Date.now() } = {}) {
  const cwd = all.main.path;
  const known = family ?? (await familyOf(cwd, { held: all.bases, now }));
  const lands = await landingsOf(cwd, known, all.bases);
  const trees = all.places.filter((one) => one.fam === 'main' && ['main', 'worktree'].includes(one.kind));
  const read1 = await limited(trees, 6, async (one) => {
    if (one.gone || one.bare) {
      return { files: [], touched: now, landed: null, lonely: 0 };
    }
    const status = await statusOf(one.path);
    const [touched, landed] = await Promise.all([
      touchedOf(one, status.files),
      one.branch ? lands.landed(one.branch) : lands.landedAt(one.at),
    ]);
    const lonely =
      landed || one.kind === 'main'
        ? 0
        : (await lonelyOf(cwd, one.at, { without: one.branch ? [one.branch] : [] })).length;
    return { files: status.files, touched, landed, lonely };
  });
  const out = trees.map((one, i) => {
    const { files, touched, landed, lonely } = read1[i];
    const verdict = judgeTree(one, {
      here: all.here,
      now,
      landed,
      young: lands.young(one.at),
      lonely,
      files: files.length,
      touched,
      goneUp: known.heads[one.branch]?.gone,
    });
    return {
      id: `t:${one.id}`,
      place: one.id,
      name: one.name,
      branch: one.branch,
      gone: one.gone,
      n: files.length,
      touched,
      landed,
      lonely,
      ...verdict,
    };
  });
  const held = new Set(trees.map((one) => one.branch).filter(Boolean));
  const free = Object.entries(known.heads).filter(
    ([name]) => name !== known.main && !held.has(name) && !all.bases.has(name),
  );
  const branches = await limited(free, 6, async ([name, head]) => {
    const landed = lands.landed(name);
    const lonely =
      landed || now - head.t <= UNUSED_DAYS * DAY ? 0 : (await lonelyOf(cwd, head.tip, { without: [name] })).length;
    const verdict = judgeBranch(name, head, { now, landed, lonely });
    return (
      verdict && { id: `b:${name}`, place: null, name, branch: name, n: 0, touched: head.t, landed, lonely, ...verdict }
    );
  });
  const files = Object.fromEntries(
    trees.map((one, i) => [
      one.id,
      read1[i].files.slice(0, 200).map(({ path: file, s, staged, work }) => ({ path: file, s, staged, work })),
    ]),
  );
  return { list: [...out, ...branches.filter(Boolean)], files };
}

export async function walkOf(root) {
  const links = [];
  const repos = [];
  const queue = [root];
  const walk = async () => {
    const dir = queue.pop();
    if (dir === undefined) {
      return;
    }
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.name === '.git') {
        repos.push(...(dir === root ? [] : [dir]));
      } else if (entry.isSymbolicLink()) {
        links.push(full);
      } else if (entry.isDirectory()) {
        queue.push(full);
      }
    }
  };
  const round = async () => {
    if (queue.length > 0) {
      await Promise.all(Array.from({ length: Math.min(WALKS, queue.length) }, walk));
      await round();
    }
  };
  await round();
  return { links, repos };
}

export const linksIn = async (root) => (await walkOf(root)).links;

async function trackedLinks(cwd) {
  const text = await read(cwd, 'ls-files', '-s', '-z');
  return new Set(
    text
      .split('\0')
      .filter((row) => row.startsWith('120000 '))
      .map((row) => path.normalize(path.join(cwd, row.split('\t')[1]))),
  );
}

export async function takeOffLinks(cwd) {
  const [links, tracked] = await Promise.all([linksIn(cwd), trackedLinks(cwd)]);
  const own = links.filter((one) => !tracked.has(path.normalize(one)));
  const taken = own.map((one) => ({ path: one, target: readlinkSync(one) }));
  for (const one of own) {
    removeDir(one);
  }
  const left = own.filter((one) => isLink(one) || existsSync(one));
  return left.length > 0
    ? refuse(`A link could not be taken off, so the folder stays: ${path.relative(cwd, left[0])}`)
    : taken;
}

export function putLinksBack(links) {
  for (const one of links.filter((x) => existsSync(path.dirname(x.path)) && !isLink(x.path) && !existsSync(x.path))) {
    symlinkSync(one.target, one.path, 'junction');
  }
}

async function ignoredIn(cwd) {
  const text = await read(cwd, 'ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z');
  const all = text.split('\0').filter(Boolean);
  const saved = [];
  const going = [];
  for (const one of all) {
    const stat = lstatSync(path.join(cwd, one), { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) {
      continue;
    }
    (stat?.isFile() && stat.size <= SAVED_BYTES ? saved : going).push(one);
  }
  return { saved, going };
}

const itemOf = (list, id) => list.find((one) => one.id === id) ?? refuse('This is not in the list any more.');

export async function lookClean({ cwd, all, body }) {
  const { list } = await verdictsOf(all);
  const ids = Array.isArray(body.ids) ? body.ids : [];
  return {
    items: await limited(
      ids.map((id) => itemOf(list, id)),
      4,
      async (item) => {
        const place = all.places.find((one) => one.id === item.place);
        if (!place || place.gone) {
          return { ...item, links: 0, saved: [], going: [] };
        }
        const { saved, going } = await ignoredIn(place.path);
        const { links, repos } = await walkOf(place.path);
        const inner = repos.map((one) => path.relative(place.path, one).replaceAll('\\', '/'));
        return { ...item, links: links.length, saved, going: going.slice(0, 12), repos: inner };
      },
    ),
    cwd,
  };
}

function mustBeFree(dir) {
  if (process.platform !== 'win32') {
    return;
  }
  const aside = `${dir}.delamain-check`;
  try {
    renameSync(dir, aside);
  } catch {
    refuse(
      `Something still has ${path.basename(dir)} open: an editor, a terminal or a program. Close it, then try again. Nothing was removed.`,
    );
  }
  renameRetry(aside, dir);
}

async function emptied(cwd) {
  const before = await statusOf(cwd);
  if (before.head) {
    await must(cwd, ['reset', '-q', '--hard', 'HEAD']);
  }
  for (const one of before.files.filter((x) => x.s === 'U')) {
    dropFile(cwd, one.path);
  }
  const after = await statusOf(cwd);
  if (!after.ok || after.files.length > 0) {
    refuse('Files changed while they were saved, so the folder stays. What was there is in Kept copies.');
  }
}

async function removeTree(context, item, place) {
  const { all, home, root } = context;
  const cwd = place.path;
  const about = {
    type: 'tree',
    what: `The worktree ${place.name}`,
    why: 'Removed in Clean-up',
    name: place.branch,
    place: place.id,
    folder: place.name,
    files: [],
  };
  const up = place.branch
    ? await line(all.main.path, 'for-each-ref', '--format=%(upstream)', `refs/heads/${place.branch}`)
    : '';
  if (place.gone) {
    await dropNote(all.main.path, place);
    return null;
  }
  if (
    (await linkedSubmodules(cwd)) > 0 &&
    existsSync(path.join(await line(cwd, 'rev-parse', '--absolute-git-dir'), 'modules'))
  ) {
    refuse(
      `${place.name} holds submodules of its own, and git removes such a folder only by force. Delamain does not do that.`,
    );
  }
  mustBeFree(cwd);
  const status = await statusOf(cwd);
  const nested = (await walkOf(cwd)).repos[0];
  if (!status.ok || nested) {
    const inner = nested && path.relative(cwd, nested).replaceAll('\\', '/');
    refuse(
      nested
        ? `${inner} in ${place.name} is a git repo of its own, so the folder stays.`
        : `git cannot read ${place.name}, so it stays.`,
    );
  }
  const { saved } = await ignoredIn(cwd);
  const files = status.files.filter((one) => one.s !== 'S').map((one) => one.path);
  const head = await headOf(cwd);
  const loose = place.branch || !head ? [] : await orphansOf(cwd, head, []);
  let id = null;
  if (files.length > 0 || saved.length > 0) {
    ({ id } = await keepFiles(cwd, files, { ...about, up, files: [...files, ...saved] }, { ignored: saved }));
  } else if (place.branch || loose.length > 0) {
    id = await keep(cwd, { ...about, up, ...(place.branch ? {} : { type: 'commits' }) }, { parents: [head] });
  }
  const now = await placesOf({ root, home });
  const again = now.places.find((one) => one.id === place.id);
  if (!again || usedBy(again, now.here)) {
    refuse(`${place.name} came into use in between, so it stays.`);
  }
  const links = await takeOffLinks(cwd);
  try {
    await emptied(cwd);
    dropTree(all.main.path, cwd);
    await dropNote(all.main.path, place);
  } catch (error) {
    putLinksBack(links);
    throw error;
  }
  return id;
}

async function dropNote(cwd, place) {
  if (place.lock?.left) {
    await must(cwd, ['worktree', 'unlock', place.path]);
  }
  const done = await run(cwd, ['worktree', 'remove', place.path], { timeoutMs: 10 * 60e3 });
  if (done.code !== 0) {
    refuse(`git did not remove ${place.name}, and Delamain does not force it:\n${saidOf(done)}`);
  }
}

export async function clean(context) {
  const { all, body } = context;
  const { list } = await verdictsOf(all);
  const item = itemOf(list, body.id);
  if (item.sort === 'use') {
    refuse(`${item.name} is in use. ${item.why}.`);
  }
  if (item.sort === 'look' && body.looked !== true) {
    refuse(`${item.name} holds work or is not merged. Look at what goes first.`);
  }
  const main = { ...context, cwd: all.main.path, place: all.main };
  if (!item.place) {
    const done = await deleteBranch({ ...main, body: { name: nameOf(item.branch) } });
    return { say: `Removed ${item.name}.`, kept: done.undo.id };
  }
  const place = all.places.find((one) => one.id === item.place);
  const tip = place.branch
    ? await line(all.main.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${place.branch}`)
    : '';
  const kept = await removeTree(context, item, place);
  const held = !place.branch || all.bases.has(place.branch) || place.branch === (await basesOf(all.main.path)).main;
  if (
    tip &&
    !held &&
    (await line(all.main.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${place.branch}`)) === tip
  ) {
    if (kept) {
      await must(all.main.path, ['branch', '-D', '--', place.branch]);
    } else {
      const after = await placesOf({ root: context.root, home: context.home });
      const done = await deleteBranch({ ...main, all: after, body: { name: place.branch } });
      return { say: `Removed ${item.name}.`, kept: done.undo.id };
    }
  }
  return { say: `Removed ${item.name}.`, kept };
}
